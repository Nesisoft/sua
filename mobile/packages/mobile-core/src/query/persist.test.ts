import { QueryClient, type QueryKey } from '@tanstack/react-query';
import { qk } from './keys';
import {
  buildSnapshot,
  createQueryPersistence,
  forDevice,
  isSavedQueryKey,
  readSnapshot,
  SAVED_CACHE_FORMAT,
  SAVED_CACHE_MAX_AGE_MS,
  type CacheOwner,
  type SavedCacheStore,
} from './persist';

/**
 * The copy of the app's data kept on the phone between launches. What these pin:
 *  - exactly which queries may be saved, with every query key classified so a
 *    new one cannot slip in without a decision;
 *  - a copy is only ever shown to the account, app and build that wrote it, and
 *    never once it is a day old;
 *  - other people's contact details never reach the phone;
 *  - sign-out leaves nothing behind, including a write that was under way.
 */

/** The queries that may be saved, by their name in `qk`. */
const SAVED = ['profile', 'status', 'parentProfile', 'wards', 'sessions', 'subjects', 'levels'];

/** Every other query, and why a stale copy of it must never be shown. */
const NEVER: Record<string, string> = {
  availabilityWindows: 'not needed to paint a screen',
  feeRules: 'money — a stale fee could be paid',
  pricingBands: 'money — a stale rate band',
  session: 'a lesson’s detail: check-in events, the log',
  wallet: 'money',
  earnings: 'money',
  payouts: 'money',
  payoutPreference: 'money',
  conversations: 'messages',
  messages: 'messages',
  notifications: 'alerts',
  progressSummaries: 'reports about a child',
  amendments: 'changes awaiting a decision',
  reviews: 'another person’s words',
  contractReview: 'not needed to paint a screen',
  disputes: 'money and disputes',
  welfareReports: 'child-safety reports',
  dispute: 'money and disputes',
  dataExport: 'everything Sua holds about the person',
  teacherSearch: 'other people’s profiles',
  teacher: 'another person’s profile',
  policy: 'nobody may accept a revised policy while reading an older saved copy',
  support: 'Sua can withdraw a wrong number; a saved copy would keep showing it',
  refunds: 'money',
  bookings: 'money, and a stale status could prompt a second payment',
  booking: 'money',
  myEscrow: 'money',
  contractEscrow: 'money',
  contractStop: 'money — when an arrangement ends and money is refunded',
  payments: 'money',
  meetingPoint: 'a home location and a phone number',
  consentStatus: 'a stale "up to date" must never close the re-consent gate',
};

/** Every key in `qk`, parameterised ones called with sample arguments. */
const ALL: Array<[string, QueryKey]> = Object.entries(qk).map(([name, key]) => [
  name,
  typeof key === 'function' ? (key as (...a: unknown[]) => QueryKey)('x', 'y') : (key as QueryKey),
]);

const OWNER: CacheOwner = { app: 'parent', userId: 'u1', build: '1:1.0.0+7' };
const NOW = 1_800_000_000_000;

function memoryStore(initial: string | null = null) {
  let value = initial;
  const calls: string[] = [];
  const store: SavedCacheStore & { value: () => string | null; calls: string[]; hangReads?: boolean } = {
    calls,
    value: () => value,
    async read() {
      calls.push('read');
      if (store.hangReads) return new Promise<string | null>(() => undefined);
      return value;
    },
    async write(v) {
      calls.push('write');
      value = v;
    },
    async remove() {
      calls.push('remove');
      value = null;
    },
  };
  return store;
}

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe('which queries may be saved', () => {
  it('saves exactly the low-risk queries, and nothing else', () => {
    const saved = ALL.filter(([, key]) => isSavedQueryKey(key)).map(([name]) => name);
    expect(saved.sort()).toEqual([...SAVED].sort());
  });

  it('has a decision for every query key — a new one fails here until classified', () => {
    const unclassified = ALL.map(([name]) => name).filter((n) => !SAVED.includes(n) && !(n in NEVER));
    expect(unclassified).toEqual([]);
    // And a stale entry in NEVER (a renamed key) is caught too.
    expect(Object.keys(NEVER).filter((n) => !(n in qk))).toEqual([]);
  });

  it('matches the whole key: the lesson list is saved, a lesson’s detail is not', () => {
    expect(isSavedQueryKey(qk.sessions)).toBe(true);
    expect(isSavedQueryKey(qk.session('s1'))).toBe(false);
    expect(isSavedQueryKey(['sessions', 'extra'])).toBe(false);
  });

  it('removes referees’ contact details from the tutor’s profile', () => {
    const profile = { fullName: 'Kofi', references: [{ refName: 'Ama', refPhone: '+233244000000' }], levels: [1] };
    expect(forDevice(qk.profile, profile)).toEqual({ fullName: 'Kofi', references: [], levels: [1] });
    // Nothing else is touched.
    const wards = [{ id: 'w1', fullName: 'Esi' }];
    expect(forDevice(qk.wards, wards)).toBe(wards);
  });
});

describe('writing and reading a copy', () => {
  it('writes only saved queries that loaded, with referees removed', async () => {
    const c = client();
    c.setQueryData(qk.wards, [{ id: 'w1', fullName: 'Esi' }]);
    c.setQueryData(qk.profile, { fullName: 'Kofi', references: [{ refPhone: '+233244000000' }] });
    c.setQueryData(qk.wallet, { balanceMinor: 5000 });
    c.setQueryData(qk.session('s1'), { id: 's1' });
    await c.prefetchQuery({ queryKey: qk.sessions, queryFn: () => Promise.reject(new Error('offline')) });

    const snap = buildSnapshot(c, OWNER, NOW);
    expect(snap).toMatchObject({ format: SAVED_CACHE_FORMAT, ...OWNER, savedAt: NOW });
    const keys = snap.state.queries.map((q) => q.queryKey);
    expect(keys).toEqual(expect.arrayContaining([qk.wards, qk.profile]));
    expect(keys).toHaveLength(2); // no wallet, no lesson detail, no failed list
    expect(JSON.stringify(snap)).not.toContain('+233244000000');
  });

  it('round-trips for the same account, app and build', () => {
    const c = client();
    c.setQueryData(qk.wards, [{ id: 'w1' }], { updatedAt: NOW });
    const raw = JSON.stringify(buildSnapshot(c, OWNER, NOW));
    const state = readSnapshot(raw, OWNER, NOW + 60_000);
    expect(state?.queries.map((q) => q.queryKey)).toEqual([qk.wards]);
  });

  it.each([
    ['another account', { ...OWNER, userId: 'u2' }, NOW],
    ['the other app', { ...OWNER, app: 'teacher' as const }, NOW],
    ['another build', { ...OWNER, build: '1:1.0.1+8' }, NOW],
    ['a copy over a day old', OWNER, NOW + SAVED_CACHE_MAX_AGE_MS + 1],
    ['a copy dated in the future', OWNER, NOW - 1],
  ])('refuses %s', (_label, owner, now) => {
    const c = client();
    c.setQueryData(qk.wards, [{ id: 'w1' }]);
    const raw = JSON.stringify(buildSnapshot(c, OWNER, NOW));
    expect(readSnapshot(raw, owner, now)).toBeNull();
  });

  it('refuses a copy written in an older format, and anything unreadable', () => {
    const c = client();
    c.setQueryData(qk.wards, [{ id: 'w1' }]);
    const old = { ...buildSnapshot(c, OWNER, NOW), format: SAVED_CACHE_FORMAT - 1 };
    expect(readSnapshot(JSON.stringify(old), OWNER, NOW)).toBeNull();
    expect(readSnapshot('{not json', OWNER, NOW)).toBeNull();
    expect(readSnapshot('null', OWNER, NOW)).toBeNull();
    expect(readSnapshot(null, OWNER, NOW)).toBeNull();
  });

  it('applies the list again on the way in, and drops data over a day old', () => {
    const c = client();
    c.setQueryData(qk.wards, [{ id: 'w1' }], { updatedAt: NOW });
    c.setQueryData(qk.sessions, [{ id: 's1' }], { updatedAt: NOW - SAVED_CACHE_MAX_AGE_MS - 1 });
    const snap = buildSnapshot(c, OWNER, NOW);
    // A copy that somehow carries a query this build would never save.
    snap.state.queries.push({ ...snap.state.queries[0], queryKey: qk.wallet, queryHash: JSON.stringify(qk.wallet) });
    const state = readSnapshot(JSON.stringify(snap), OWNER, NOW);
    expect(state?.queries.map((q) => q.queryKey)).toEqual([qk.wards]);
  });
});

describe('the saved copy across a session', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const persistence = (c: QueryClient, store: SavedCacheStore) =>
    createQueryPersistence(c, store, { app: OWNER.app, build: OWNER.build, now: () => Date.now(), saveDelayMs: 1000 });

  it('restores this account’s copy into the cache', async () => {
    const source = client();
    source.setQueryData(qk.wards, [{ id: 'w1', fullName: 'Esi' }]);
    const store = memoryStore(JSON.stringify(buildSnapshot(source, OWNER, Date.now())));

    const c = client();
    await persistence(c, store).restore('u1');
    expect(c.getQueryData(qk.wards)).toEqual([{ id: 'w1', fullName: 'Esi' }]);
  });

  it('never restores another account’s copy, and deletes it', async () => {
    const source = client();
    source.setQueryData(qk.wards, [{ id: 'w1', fullName: 'Esi' }]);
    const store = memoryStore(JSON.stringify(buildSnapshot(source, OWNER, Date.now())));

    const c = client();
    await persistence(c, store).restore('u2');
    expect(c.getQueryData(qk.wards)).toBeUndefined();
    expect(store.value()).toBeNull();
  });

  it('starts without the copy when reading it is too slow, and keeps it', async () => {
    const store = memoryStore('{"kept":true}');
    store.hangReads = true;
    const c = client();
    const done = persistence(c, store).restore('u1');
    await jest.advanceTimersByTimeAsync(1_500);
    await expect(done).resolves.toBeUndefined();
    expect(store.value()).toBe('{"kept":true}');
  });

  it('saves changes to saved queries, at most once a second', async () => {
    const store = memoryStore();
    const c = client();
    persistence(c, store).start('u1');

    c.setQueryData(qk.wallet, { balanceMinor: 1 });
    await jest.advanceTimersByTimeAsync(5_000);
    expect(store.calls).not.toContain('write'); // not a saved query

    c.setQueryData(qk.wards, [{ id: 'w1' }]);
    c.setQueryData(qk.sessions, [{ id: 's1' }]);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(store.calls.filter((x) => x === 'write')).toHaveLength(1);
    const saved = JSON.parse(store.value() ?? '{}');
    expect(saved.userId).toBe('u1');
    expect(saved.state.queries).toHaveLength(2);
  });

  it('writes nothing once stopped, even a save already scheduled', async () => {
    const store = memoryStore();
    const c = client();
    const p = persistence(c, store);
    p.start('u1');
    c.setQueryData(qk.wards, [{ id: 'w1' }]);
    p.stop();
    await jest.advanceTimersByTimeAsync(5_000);
    c.setQueryData(qk.wards, [{ id: 'w2' }]);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(store.calls).not.toContain('write');
  });

  it('stops listening to the cache when it stops, so nothing is left running', () => {
    const c = client();
    const p = persistence(c, memoryStore());
    p.start('u1');
    expect(c.getQueryCache().hasListeners()).toBe(true);
    p.stop();
    expect(c.getQueryCache().hasListeners()).toBe(false);
    // Starting again for the next account replaces the listener, never adds one.
    p.start('u1');
    p.start('u2');
    p.stop();
    expect(c.getQueryCache().hasListeners()).toBe(false);
  });

  it('wipes the copy and the in-memory cache, after a write already under way', async () => {
    let finishWrite: () => void = () => undefined;
    const store = memoryStore();
    const slowWrite = store.write;
    store.write = (v) =>
      new Promise<void>((resolve) => {
        finishWrite = () => {
          void slowWrite(v).then(resolve);
        };
      });
    const c = client();
    const p = persistence(c, store);
    p.start('u1');
    c.setQueryData(qk.wards, [{ id: 'w1' }]);
    await jest.advanceTimersByTimeAsync(1_000); // the write is now in progress

    const wiping = p.wipe();
    finishWrite();
    await wiping;
    // The write landed BEFORE the delete, so nothing of this account is left.
    expect(store.value()).toBeNull();
    expect(c.getQueryData(qk.wards)).toBeUndefined();
    expect(c.getQueryCache().getAll()).toHaveLength(0);
  });

  it('never writes the previous account’s data under the next account', async () => {
    const store = memoryStore();
    const c = client();
    const p = persistence(c, store);
    p.start('u1');
    c.setQueryData(qk.wards, [{ id: 'w1' }]);
    await p.wipe(); // sign-out before the save fired
    p.start('u2');
    await jest.advanceTimersByTimeAsync(5_000);
    expect(store.calls).not.toContain('write');
  });
});
