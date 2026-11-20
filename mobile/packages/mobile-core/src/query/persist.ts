import { dehydrate, hydrate, type DehydratedState, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { AuthApp } from '@sua/shared';
import { qk } from './keys';

/**
 * What the app keeps on the phone between launches, so Home paints from the last
 * copy instead of a skeleton while the network catches up.
 *
 * The rule is deliberately narrow: **names and the timetable, nothing else.**
 * Everything saved is refetched on the first screen that uses it, so a saved copy
 * only ever stands in for a moment. What decides the list is what a stale copy
 * could make someone DO in that moment:
 *  - **No money.** A stale balance, booking status or fee could prompt a payment
 *    or a withdrawal on a figure that is no longer true.
 *  - **No messages, alerts or other people's contact details.**
 *  - **No policy text**, so nobody accepts a revised document while reading an
 *    older saved copy of it.
 *  - **No support or emergency numbers.** Sua can withdraw a wrong number by
 *    emptying a setting; a saved copy would keep showing it.
 *  - **No consent status**: the re-consent gate must never be closed by a stale
 *    "you're up to date".
 *
 * The copy belongs to ONE account on ONE app build, expires after a day, and is
 * deleted whenever the session ends. See `auth/store.ts` for when each happens.
 */

/** Bump to discard every copy written by older code. */
export const SAVED_CACHE_FORMAT = 1;
/** Anything older than this is dropped rather than shown. */
export const SAVED_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Changes are written at most this often. */
export const SAVE_DELAY_MS = 1_000;
/**
 * How long launch waits for the saved copy. The native splash is held until the
 * auth store has hydrated, so a slow read must never hold it longer than this.
 */
export const RESTORE_DEADLINE_MS = 1_500;

/**
 * Exactly the queries that may be written to the phone, matched on the WHOLE key:
 * `['sessions']` (the list) is saved, `['sessions', id]` (a lesson's detail, with
 * its check-in events and log) is not.
 *
 * `query/persist.test.ts` classifies every key in `qk`, so adding a query key
 * forces a decision about whether it may be saved.
 */
export const SAVED_QUERY_KEYS: readonly QueryKey[] = [
  qk.profile, // the tutor's own profile — referees' phone numbers are removed first
  qk.status, // the tutor's verification status
  qk.parentProfile,
  qk.wards, // the parent's own children
  qk.sessions, // the lesson LIST
  qk.subjects,
  qk.levels,
];

const keyId = (key: QueryKey) => JSON.stringify(key);
const SAVED = new Set(SAVED_QUERY_KEYS.map(keyId));

export const isSavedQueryKey = (key: QueryKey): boolean => SAVED.has(keyId(key));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * What of a query's data may go on the phone. The tutor's profile carries their
 * referees' names and phone numbers — other people's contact details — so those
 * are removed. Nothing reads referees from this query: onboarding loads them
 * fresh from the API every time.
 */
export function forDevice(key: QueryKey, data: unknown): unknown {
  if (keyId(key) === keyId(qk.profile) && isRecord(data)) return { ...data, references: [] };
  return data;
}

/** Who a saved copy belongs to. All three must match for it to be used. */
export interface CacheOwner {
  app: AuthApp;
  userId: string;
  /** The app build that wrote it. A newer build may read data differently. */
  build: string;
}

export interface SavedQueryCache extends CacheOwner {
  format: number;
  savedAt: number;
  state: DehydratedState;
}

const savable = (q: Query) => q.state.status === 'success' && isSavedQueryKey(q.queryKey);

/** The copy to write: only saved keys that loaded successfully, with other people's details removed. */
export function buildSnapshot(client: QueryClient, owner: CacheOwner, now: number): SavedQueryCache {
  const state = dehydrate(client, { shouldDehydrateQuery: savable, shouldDehydrateMutation: () => false });
  return {
    format: SAVED_CACHE_FORMAT,
    ...owner,
    savedAt: now,
    state: {
      mutations: [],
      queries: state.queries.map((q) => ({ ...q, state: { ...q.state, data: forDevice(q.queryKey, q.state.data) } })),
    },
  };
}

/**
 * The saved state, if this copy may be shown to this account on this build;
 * otherwise null. Never throws: a corrupt copy is treated as no copy.
 *
 * The allowlist is applied again on the way IN, so a copy can never put a query
 * into the cache that this build would not itself have saved.
 */
export function readSnapshot(raw: string | null, owner: CacheOwner, now: number): DehydratedState | null {
  if (!raw) return null;
  let saved: Partial<SavedQueryCache>;
  try {
    saved = JSON.parse(raw) as Partial<SavedQueryCache>;
  } catch {
    return null;
  }
  if (!isRecord(saved) || saved.format !== SAVED_CACHE_FORMAT) return null;
  if (saved.app !== owner.app || saved.userId !== owner.userId || saved.build !== owner.build) return null;
  const savedAt = saved.savedAt;
  // A copy dated in the future means the clock moved; its age cannot be trusted.
  if (typeof savedAt !== 'number' || savedAt > now || now - savedAt > SAVED_CACHE_MAX_AGE_MS) return null;
  const queries = Array.isArray(saved.state?.queries) ? saved.state.queries : [];
  const fresh = queries.filter(
    (q) =>
      isRecord(q) &&
      Array.isArray(q.queryKey) &&
      isSavedQueryKey(q.queryKey) &&
      q.state?.status === 'success' &&
      typeof q.state.dataUpdatedAt === 'number' &&
      now - q.state.dataUpdatedAt <= SAVED_CACHE_MAX_AGE_MS,
  );
  return { mutations: [], queries: fresh };
}

/** Where the copy lives. One file per app; see `query/cache-store.ts`. */
export interface SavedCacheStore {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  remove(): Promise<void>;
}

/** What the auth store drives. None of these ever throw. */
export interface SessionCache {
  /** Put this account's saved copy into the query cache, if there is a usable one. */
  restore(userId: string): Promise<void>;
  /** Start saving changes for this account. */
  start(userId: string): void;
  /** Stop saving (the session is ending). */
  stop(): void;
  /** Delete the saved copy and empty the in-memory cache. */
  wipe(): Promise<void>;
}

export interface QueryPersistenceOptions {
  app: AuthApp;
  build: string;
  now?: () => number;
  saveDelayMs?: number;
  restoreDeadlineMs?: number;
}

const TIMED_OUT = Symbol('timed out');

export function createQueryPersistence(
  client: QueryClient,
  store: SavedCacheStore,
  options: QueryPersistenceOptions,
): SessionCache {
  const now = options.now ?? Date.now;
  const saveDelayMs = options.saveDelayMs ?? SAVE_DELAY_MS;
  const restoreDeadlineMs = options.restoreDeadlineMs ?? RESTORE_DEADLINE_MS;

  let owner: CacheOwner | null = null;
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Writes run one after another; wipe() waits for the last before deleting.
  let writing: Promise<void> = Promise.resolve();

  const save = () => {
    timer = null;
    if (!owner) return;
    const value = JSON.stringify(buildSnapshot(client, owner, now()));
    writing = writing.then(() =>
      store.write(value).catch(() => {
        // A copy that fails to save costs only speed on the next launch.
      }),
    );
  };

  // Stopping cancels the pending save and the subscription, so nothing of the
  // account that is leaving can be written after this returns — except a write
  // already under way, which wipe() waits for.
  const stop = () => {
    owner = null;
    unsubscribe?.();
    unsubscribe = null;
    if (timer) clearTimeout(timer);
    timer = null;
  };

  return {
    async restore(userId) {
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        const raw = await Promise.race([
          store.read(),
          new Promise<typeof TIMED_OUT>((resolve) => {
            deadline = setTimeout(() => resolve(TIMED_OUT), restoreDeadlineMs);
          }),
        ]);
        // Too slow: start without it. The copy may be perfectly good, so keep it.
        if (raw === TIMED_OUT) return;
        const state = readSnapshot(raw, { app: options.app, userId, build: options.build }, now());
        if (state) {
          hydrate(client, state);
          return;
        }
        // Someone else's, too old, from another build or unreadable: get rid of it.
        if (raw !== null) await store.remove().catch(() => undefined);
      } catch {
        // Launch must never fail over a cache.
      } finally {
        clearTimeout(deadline);
      }
    },

    start(userId) {
      stop();
      owner = { app: options.app, userId, build: options.build };
      unsubscribe = client.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' && event.type !== 'removed') return;
        if (!isSavedQueryKey(event.query.queryKey) || timer) return;
        timer = setTimeout(save, saveDelayMs);
      });
    },

    stop,

    async wipe() {
      stop();
      // Let a write already under way finish first, or it could land after the
      // delete and leave this account's copy behind.
      await writing.catch(() => undefined);
      await store.remove().catch(() => undefined);
      await client.cancelQueries().catch(() => undefined);
      client.clear();
    },
  };
}
