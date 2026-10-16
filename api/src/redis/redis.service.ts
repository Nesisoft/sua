import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { AppConfigService } from '../config/app-config.service';

/**
 * How long any single Redis command may take before it is abandoned.
 *
 * ioredis has NO default here, and "no default" does not mean "fails eventually"
 * — it means a command issued to a socket that is open but silent never settles.
 * `maxRetriesPerRequest` does not cover it either: that governs a connection
 * ioredis KNOWS is down. A failover, a network partition or an overloaded
 * instance all look like a healthy socket that has simply stopped answering.
 *
 * That used to be survivable because Redis sat off the request path for most
 * routes. It no longer does: the throttler guard is a global APP_GUARD, so every
 * request — `/health` included — now asks Redis a question first. Without a bound
 * here, a degraded Redis stops being slow and starts being a hang, and since
 * render.yaml points `healthCheckPath` at `/health/ready`, the host would then
 * take a merely-degraded service out of rotation entirely.
 *
 * 2s is ~1000x the same-region round trip this runs against in production and
 * well beyond any plausible load spike, so it cannot fire in normal operation;
 * it exists only to convert "forever" into "an error a caller can handle".
 */
const COMMAND_TIMEOUT_MS = 2_000;

/** The exact message ioredis rejects a timed-out command with (Command.ts `setTimeout`). */
const COMMAND_TIMED_OUT = 'Command timed out';

/**
 * Rebuild the connection when a command times out.
 *
 * A timeout alone is only half a fix. ioredis rejects the command client-side
 * but leaves the socket, and the un-answered command at the head of its queue:
 * every later reply is then matched to the wrong request, so the connection is
 * desynced for good. Measured against a silent Redis, the API went from hanging
 * to answering every request in exactly `commandTimeout` — and stayed that way
 * 36s after the fault was lifted. "Degraded forever" is better than "hung
 * forever" and still not acceptable.
 *
 * `disconnect(true)` is the way back: unlike the no-arg form it leaves
 * `manuallyClosing` unset, so ioredis's own retry strategy builds a fresh,
 * in-sync connection. A timeout cannot reach `reconnectOnError` — that only
 * sees error REPLIES from the server, and this error never came from one — so
 * it has to be observed here, at `sendCommand`, which Redis.ts funnels every
 * command through.
 *
 * Observing must not consume: the caller keeps the original rejection, and the
 * derived promise is caught so it cannot surface as an unhandled rejection of
 * its own.
 */
function healOnCommandTimeout(client: Redis): void {
  const logger = new Logger(RedisService.name);
  const send = client.sendCommand.bind(client);

  client.sendCommand = ((...args: Parameters<Redis['sendCommand']>) => {
    const result = send(...args);
    void Promise.resolve(result).catch((err: unknown) => {
      if (!(err instanceof Error) || err.message !== COMMAND_TIMED_OUT) return;
      // One reconnect per fault, not one per command: during an outage every
      // in-flight command times out together, and disconnecting on each would
      // tear down the replacement connection as fast as it is built.
      if (client.status !== 'ready') return;
      logger.warn('Redis command timed out; reconnecting to resynchronise');
      client.disconnect(true);
    });
    return result;
  }) as Redis['sendCommand'];
}

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;

  constructor(config: AppConfigService) {
    this.client = new Redis(config.env.REDIS_URL, {
      maxRetriesPerRequest: 3,
      lazyConnect: false,
      commandTimeout: COMMAND_TIMEOUT_MS,
    });
    healOnCommandTimeout(this.client);
  }

  ping(): Promise<string> {
    return this.client.ping();
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }
}
