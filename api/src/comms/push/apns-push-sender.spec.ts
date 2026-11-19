import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type Http2Server, type IncomingHttpHeaders } from 'node:http2';
import type { AddressInfo } from 'node:net';
import type { AppConfigService } from '../../config/app-config.service';
import { ApnsPushSender, isApnsConfigured } from './apns-push-sender';
import { PushTokenRevoked, type PushTarget } from './push-types';

/**
 * The APNs sender against a local cleartext HTTP/2 server standing in for
 * Apple. What it pins:
 *  - the provider token is a real ES256 JWT that verifies with the key's public
 *    half, and is reused rather than re-minted on every push;
 *  - the topic is the right app's bundle id;
 *  - the data sits under `body`, where expo-notifications reads it on iOS;
 *  - only a dead token is reported as one — a bad topic or bad key never is,
 *    or one misconfiguration would delete every iPhone registration.
 */

interface Seen {
  host: 'production' | 'sandbox';
  headers: IncomingHttpHeaders;
  body: string;
}

type Reply = { status: number; reason?: string } | 'hang';

describe('ApnsPushSender', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const seen: Seen[] = [];
  let replies: Record<'production' | 'sandbox', (token: string) => Reply>;
  const servers: Http2Server[] = [];
  const urls: Record<'production' | 'sandbox', string> = { production: '', sandbox: '' };
  let sender: ApnsPushSender;

  const listen = (host: 'production' | 'sandbox') =>
    new Promise<string>((resolve) => {
      const server = createServer();
      server.on('stream', (stream, headers) => {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => {
          seen.push({ host, headers, body: Buffer.concat(chunks).toString('utf8') });
          const token = String(headers[':path']).split('/').pop() ?? '';
          const reply = replies[host](decodeURIComponent(token));
          if (reply === 'hang') return;
          stream.respond({ ':status': reply.status, 'apns-id': String(headers['apns-id']) });
          stream.end(reply.reason ? JSON.stringify({ reason: reply.reason }) : undefined);
        });
      });
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
      servers.push(server);
    });

  const config = (overrides: Record<string, string> = {}) =>
    ({
      env: {
        APNS_KEY_P8: pem,
        APNS_KEY_ID: 'KEY123ABCD',
        APNS_TEAM_ID: 'TEAM456XYZ',
        APNS_BASE_URL: urls.production,
        APNS_SANDBOX_URL: urls.sandbox,
        ...overrides,
      },
    }) as unknown as AppConfigService;

  const parentPhone: PushTarget = { token: 'a1b2c3', platform: 'ios', app: 'parent' };
  const message = {
    title: 'Lesson reminder',
    body: 'Kojo’s lesson is tomorrow at 4:00pm',
    data: { template: 'session_reminder', notificationId: '0f4c2a7e-1b2c-4d5e-8f90-123456789abc', sessionId: 's1' },
  };

  beforeAll(async () => {
    urls.production = await listen('production');
    urls.sandbox = await listen('sandbox');
  });

  afterAll(async () => {
    await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  });

  beforeEach(() => {
    seen.length = 0;
    replies = { production: () => ({ status: 200 }), sandbox: () => ({ status: 200 }) };
    sender = new ApnsPushSender(config());
  });

  afterEach(() => sender.onModuleDestroy());

  it('sends an alert to the app’s bundle id with the data where iOS reads it', async () => {
    const res = await sender.send(parentPhone, message);

    expect(res.providerRef).toBe(message.data.notificationId);
    expect(seen).toHaveLength(1);
    const [req] = seen;
    expect(req.host).toBe('production');
    expect(req.headers[':method']).toBe('POST');
    expect(req.headers[':path']).toBe('/3/device/a1b2c3');
    expect(req.headers['apns-topic']).toBe('com.nesisoftinc.suaparent');
    expect(req.headers['apns-push-type']).toBe('alert');
    expect(req.headers['apns-priority']).toBe('10');
    expect(req.headers['apns-id']).toBe(message.data.notificationId);
    // `body`, not top-level keys: expo-notifications reads userInfo["body"] on iOS.
    expect(JSON.parse(req.body)).toEqual({
      aps: { alert: { title: message.title, body: message.body }, sound: 'default' },
      body: message.data,
    });
  });

  it('uses the tutor app’s bundle id for a tutor', async () => {
    await sender.send({ ...parentPhone, app: 'teacher' }, message);
    expect(seen[0].headers['apns-topic']).toBe('com.nesisoftinc.suatutor');
  });

  it('signs a provider token Apple can verify, and reuses it', async () => {
    await sender.send(parentPhone, message);
    await sender.send(parentPhone, message);
    const [a, b] = seen.map((s) => String(s.headers.authorization));
    expect(a).toBe(b);

    const jwt = a.replace(/^bearer /, '');
    const [h, c, sig] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'KEY123ABCD' });
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString()) as { iss: string; iat: number };
    expect(claims.iss).toBe('TEAM456XYZ');
    expect(Math.abs(claims.iat - Date.now() / 1000)).toBeLessThan(60);
    const ok = verify(
      'sha256',
      Buffer.from(`${h}.${c}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sig, 'base64url'),
    );
    expect(ok).toBe(true);
  });

  it('mints a new provider token after 50 minutes, not before', () => {
    const t0 = 1_800_000_000_000;
    const first = sender.providerJwt(t0);
    expect(sender.providerJwt(t0 + 49 * 60_000)).toBe(first);
    expect(sender.providerJwt(t0 + 51 * 60_000)).not.toBe(first);
  });

  it('reads a key whose newlines were escaped when pasted into a dashboard', async () => {
    sender = new ApnsPushSender(config({ APNS_KEY_P8: pem.replace(/\n/g, '\\n') }));
    await expect(sender.send(parentPhone, message)).resolves.toBeDefined();
  });

  it('retries a development build’s token against the sandbox, then goes there first', async () => {
    replies.production = () => ({ status: 400, reason: 'BadDeviceToken' });

    await sender.send(parentPhone, message);
    expect(seen.map((s) => s.host)).toEqual(['production', 'sandbox']);

    seen.length = 0;
    await sender.send(parentPhone, message);
    expect(seen.map((s) => s.host)).toEqual(['sandbox']);
  });

  it('reports an uninstalled app’s token as dead', async () => {
    replies.production = () => ({ status: 410, reason: 'Unregistered' });
    await expect(sender.send(parentPhone, message)).rejects.toBeInstanceOf(PushTokenRevoked);
  });

  it('reports a token neither host recognises as dead', async () => {
    replies.production = () => ({ status: 400, reason: 'BadDeviceToken' });
    replies.sandbox = () => ({ status: 400, reason: 'BadDeviceToken' });
    await expect(sender.send(parentPhone, message)).rejects.toBeInstanceOf(PushTokenRevoked);
  });

  it.each([
    ['a token for another app (a wrong topic is OUR mistake)', 400, 'DeviceTokenNotForTopic'],
    ['a bad provider key', 403, 'InvalidProviderToken'],
    ['Apple being down', 503, 'ServiceUnavailable'],
  ])('never reports %s as a dead token', async (_label, status, reason) => {
    replies.production = () => ({ status, reason });
    const err = await sender.send(parentPhone, message).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PushTokenRevoked);
    expect((err as Error).message).toContain(reason);
  });

  it('gives up on a host that never answers', async () => {
    replies.production = () => 'hang';
    sender.requestDeadlineMs = 200;
    await expect(sender.send(parentPhone, message)).rejects.toThrow(/did not answer/);
  });

  it('refuses a payload over Apple’s 4KB limit instead of sending it', async () => {
    const big = { ...message, body: 'x'.repeat(5000) };
    await expect(sender.send(parentPhone, big)).rejects.toThrow(/limit is 4096/);
    expect(seen).toHaveLength(0);
  });

  it('counts as configured only when all three credentials are set', () => {
    const env = { APNS_KEY_P8: pem, APNS_KEY_ID: 'K', APNS_TEAM_ID: 'T' };
    expect(isApnsConfigured(env)).toBe(true);
    expect(isApnsConfigured({ ...env, APNS_TEAM_ID: '  ' })).toBe(false);
    expect(isApnsConfigured({ ...env, APNS_KEY_P8: '' })).toBe(false);
  });
});
