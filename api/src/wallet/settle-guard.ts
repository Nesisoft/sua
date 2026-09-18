/**
 * The settlement fault-isolation contract, shared by the guard that writes it
 * and the monitor that reads it.
 *
 * A row that keeps failing is quarantined out of the settle sweep so one bad
 * session cannot abort every teacher's payout. That is the right behaviour, but
 * it is also SILENT: the money simply stops moving, and because nothing was
 * posted the ledger still reconciles to zero. Whoever detects a quarantine has
 * to agree with the guard about the key shape and the threshold, or the alert
 * quietly stops firing — so both read these.
 */

/** Consecutive failures after which a row is dropped from the sweep. */
export const SETTLE_MAX_ATTEMPTS = 5;

/**
 * Failure counters self-expire, so a row fixed by a later deploy heals without
 * manual cleanup. It also means a still-broken row silently re-enters the sweep
 * a week later and burns its attempts again — which is exactly why the
 * quarantine has to raise an alert rather than rely on someone reading logs.
 */
export const SETTLE_FAILURE_TTL_SECONDS = 7 * 86_400;

/** Attempt counter for one session (INCR'd by the guard). */
export function settleFailureKey(sessionId: string): string {
  return `settle:fail:${sessionId}`;
}

/** Why it last failed — the one thing an operator needs that the count doesn't say. */
export function settleReasonKey(sessionId: string): string {
  return `settle:why:${sessionId}`;
}

/** The glob the monitor scans. Deliberately narrower than `settle:*`. */
export const SETTLE_FAILURE_KEY_GLOB = 'settle:fail:*';

/** Recover the session id from a scanned counter key. */
export function sessionIdFromFailureKey(key: string): string {
  return key.slice('settle:fail:'.length);
}
