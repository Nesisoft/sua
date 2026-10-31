import { Logger, type INestApplication } from '@nestjs/common';

/** The sliver of Express this needs; `getInstance()` is typed `any`. */
interface Settable {
  set(setting: string, value: unknown): void;
}

/**
 * Tell Express how many reverse proxies are in front of it.
 *
 * `req.ip` is what `@nestjs/throttler` buckets by (`getTracker(req) { return
 * req.ip }`) and what `@Ip()` hands to every consent record and to the
 * child-safety declaration's `signature_ip`. Until this was set, Express
 * ignored `X-Forwarded-For` entirely and both resolved to the socket address —
 * the edge proxy — so one rate-limit bucket was shared by everyone and every
 * stored IP was the same meaningless value.
 *
 * Lives here rather than inline in `bootstrap()` because `createTestApp` builds
 * its own application and would otherwise not have it, which would leave a
 * security control with no end-to-end test. Both call this.
 *
 * The count must equal the real number of proxies; see `TRUST_PROXY_HOPS` in
 * the env schema for what each error costs.
 */
export function applyProxyTrust(app: INestApplication, hops: number): void {
  (app.getHttpAdapter().getInstance() as Settable).set('trust proxy', hops);
}

/**
 * Say what is in effect at boot, and complain in production when nothing is
 * trusted — that is the configuration where the limiter quietly does nothing.
 */
export function logProxyTrust(hops: number, production: boolean): void {
  const logger = new Logger('TrustProxy');
  if (hops > 0) {
    logger.log(`trusting ${hops} proxy hop(s) when resolving the client address`);
    return;
  }
  const message =
    'TRUST_PROXY_HOPS=0: the client address is the socket address. Behind a ' +
    'proxy this means every caller shares one rate-limit bucket and consent ' +
    'records store the proxy address.';
  if (production) logger.warn(message);
  else logger.log(message);
}
