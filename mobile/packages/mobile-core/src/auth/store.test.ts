import { ApiError } from '../api/errors';
import { SuaApi, type AuthSession } from '../api/client';
import { createAuthStore, PUSH_TOKEN_DEADLINE_MS } from './store';
import type { PersistedSession, TokenStorage } from './storage';

/**
 * Sua ships one app per audience over a single OTP endpoint, so the shared auth
 * store is told which app it lives in. These cover the client half of that rule —
 * the server is the real boundary, but the store must not persist (or rehydrate)
 * a session belonging to the other app.
 */

function fakeApi(session: Partial<AuthSession> & { role: string }) {
  const tokens: (string | undefined)[] = [];
  const api = {
    setToken: (t?: string) => tokens.push(t),
    setUnauthorizedHandler: () => undefined,
    holdRequestsUntil: () => undefined,
    verifyOtp: async () => ({
      accessToken: 'access',
      refreshToken: 'refresh',
      userId: 'u1',
      created: false,
      ...session,
    }),
    logout: async () => undefined,
  } as unknown as SuaApi;
  return { api, tokens };
}

/**
 * Local in-memory storage rather than the package's `memoryTokenStorage` — that
 * lives in ./storage alongside the secure-store implementation, which imports
 * react-native at module scope and cannot load in this node test environment.
 */
function storageWith(session: PersistedSession | null): TokenStorage {
  let value = session;
  const flags = new Set<string>();
  return {
    async load() {
      return value;
    },
    async save(s) {
      value = s;
    },
    async clear() {
      value = null;
    },
    async getFlag(key) {
      return flags.has(key);
    },
    async setFlag(key) {
      flags.add(key);
    },
  };
}

const TUTOR_SESSION: PersistedSession = {
  accessToken: 'a',
  refreshToken: 'r',
  userId: 'u1',
  role: 'teacher',
};

describe('createAuthStore — app/role separation', () => {
  it('refuses a sign-in whose role belongs to the other app', async () => {
    const { api, tokens } = fakeApi({ role: 'teacher' });
    const storage = storageWith(null);
    const useAuth = createAuthStore(api, storage, 'parent');

    await expect(useAuth.getState().login('+233240000000', '123456')).rejects.toBeInstanceOf(ApiError);

    // nothing persisted, and the token verifyOtp installed was cleared
    expect(useAuth.getState().session).toBeNull();
    expect(await storage.load()).toBeNull();
    expect(tokens[tokens.length - 1]).toBeUndefined();
  });

  it('accepts a sign-in for its own app', async () => {
    const { api } = fakeApi({ role: 'teacher' });
    const storage = storageWith(null);
    const useAuth = createAuthStore(api, storage, 'teacher');

    await expect(useAuth.getState().login('+233240000000', '123456')).resolves.toEqual({ created: false });
    expect(useAuth.getState().session).toMatchObject({ role: 'teacher' });
    expect(await storage.load()).toMatchObject({ role: 'teacher' });
  });

  it('evicts a stored session from the other app on hydrate', async () => {
    // A device that signed in cross-app before this rule existed still holds a
    // valid token; rehydrating it would 403 every screen with no way back to login.
    const { api } = fakeApi({ role: 'teacher' });
    const storage = storageWith(TUTOR_SESSION);
    const useAuth = createAuthStore(api, storage, 'parent');

    await useAuth.getState().hydrate();

    expect(useAuth.getState().hydrated).toBe(true);
    expect(useAuth.getState().session).toBeNull();
    expect(await storage.load()).toBeNull();
  });

  it('keeps a stored session that belongs to this app', async () => {
    const { api } = fakeApi({ role: 'teacher' });
    const storage = storageWith(TUTOR_SESSION);
    const useAuth = createAuthStore(api, storage, 'teacher');

    await useAuth.getState().hydrate();

    expect(useAuth.getState().session).toMatchObject({ role: 'teacher' });
  });

  it('admits both staff roles to the console and nothing else', async () => {
    for (const role of ['admin', 'super_admin']) {
      const { api } = fakeApi({ role });
      const useAuth = createAuthStore(api, storageWith(null), 'admin');
      await expect(useAuth.getState().login('+233240000000', '123456')).resolves.toBeTruthy();
    }
    const { api } = fakeApi({ role: 'parent' });
    const useAuth = createAuthStore(api, storageWith(null), 'admin');
    await expect(useAuth.getState().login('+233240000000', '123456')).rejects.toBeInstanceOf(ApiError);
  });
});

/**
 * The refresh handler is the only place a session ends without the user asking.
 * The server's rotation now re-reads the account's status from the database, so
 * "the refresh call failed" covers a database blip and a dropped connection as
 * well as a dead token — and signing a healthy user out mid-task, losing what
 * they were doing, is far worse than letting the next request retry.
 */
describe('createAuthStore — when a token refresh fails', () => {
  function storeWithFailingRefresh(err: unknown) {
    let handler: (() => Promise<string | null>) | undefined;
    const storage = storageWith(TUTOR_SESSION);
    const api = {
      setToken: () => undefined,
      setUnauthorizedHandler: (h: () => Promise<string | null>) => {
        handler = h;
      },
      holdRequestsUntil: () => undefined,
      refresh: async () => {
        throw err;
      },
      logout: async () => undefined,
    } as unknown as SuaApi;
    const useStore = createAuthStore(api, storage, 'teacher');
    return { useStore, storage, run: () => handler!() };
  }

  it('keeps the session when the server never answered', async () => {
    const { useStore, storage, run } = storeWithFailingRefresh(new ApiError(0, 'Request timed out'));
    await useStore.getState().hydrate();
    expect(await run()).toBeNull();
    expect(useStore.getState().session).not.toBeNull();
    expect(await storage.load()).not.toBeNull();
  });

  it('keeps the session when the server failed, not the token', async () => {
    const { useStore, run } = storeWithFailingRefresh(new ApiError(500, 'Internal server error'));
    await useStore.getState().hydrate();
    expect(await run()).toBeNull();
    expect(useStore.getState().session).not.toBeNull();
  });

  it('signs out when the refresh is actually refused', async () => {
    const { useStore, storage, run } = storeWithFailingRefresh(
      new ApiError(401, 'Refresh token has been revoked'),
    );
    await useStore.getState().hydrate();
    expect(await run()).toBeNull();
    expect(useStore.getState().session).toBeNull();
    expect(await storage.load()).toBeNull();
  });

  it('signs out when the account is no longer active', async () => {
    const { useStore, run } = storeWithFailingRefresh(new ApiError(403, 'Account is not active'));
    await useStore.getState().hydrate();
    expect(await run()).toBeNull();
    expect(useStore.getState().session).toBeNull();
  });
});

/**
 * Sign-out names the phone it is leaving, so the server stops delivering the
 * account's notifications to it. The token lookup touches a native module, so
 * it is the one part of sign-out that can fail or stall, and sign-out must
 * still finish when it does: these pin both halves.
 */
describe('createAuthStore — signing out names this phone', () => {
  function storeWithLogout(pushToken?: () => Promise<string | null>) {
    const calls: unknown[][] = [];
    const storage = storageWith(TUTOR_SESSION);
    const api = {
      setToken: () => undefined,
      setUnauthorizedHandler: () => undefined,
      holdRequestsUntil: () => undefined,
      logout: async (...args: unknown[]) => {
        calls.push(args);
      },
    } as unknown as SuaApi;
    const useStore = createAuthStore(api, storage, 'teacher', pushToken ? { pushToken } : {});
    return { useStore, storage, calls };
  }

  it('sends the push token, so the server stops notifying this phone', async () => {
    const { useStore, storage, calls } = storeWithLogout(async () => 'fcm_tok');
    await useStore.getState().hydrate();
    await useStore.getState().logout();
    expect(calls).toEqual([['r', 'fcm_tok']]);
    expect(useStore.getState().session).toBeNull();
    expect(await storage.load()).toBeNull();
  });

  it('signs out without a token when the phone has none', async () => {
    const { useStore, calls } = storeWithLogout(async () => null);
    await useStore.getState().hydrate();
    await useStore.getState().logout();
    expect(calls).toEqual([['r', undefined]]);
  });

  it('signs out as before when no lookup is wired in', async () => {
    const { useStore, calls } = storeWithLogout();
    await useStore.getState().hydrate();
    await useStore.getState().logout();
    expect(calls).toEqual([['r', undefined]]);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('native module missing'))],
    [
      'throws',
      () => {
        throw new Error('boom');
      },
    ],
  ])('still signs out when the token lookup %s', async (_how, lookup) => {
    const { useStore, storage, calls } = storeWithLogout(lookup as () => Promise<string | null>);
    await useStore.getState().hydrate();
    await useStore.getState().logout();
    expect(calls).toEqual([['r', undefined]]);
    expect(useStore.getState().session).toBeNull();
    expect(await storage.load()).toBeNull();
  });

  it('does not wait forever for a lookup that never answers', async () => {
    const { useStore, storage, calls } = storeWithLogout(() => new Promise<string | null>(() => undefined));
    await useStore.getState().hydrate();
    jest.useFakeTimers();
    try {
      const done = useStore.getState().logout();
      await jest.advanceTimersByTimeAsync(PUSH_TOKEN_DEADLINE_MS);
      await done;
    } finally {
      jest.useRealTimers();
    }
    expect(calls).toEqual([['r', undefined]]);
    expect(useStore.getState().session).toBeNull();
    expect(await storage.load()).toBeNull();
  });
});

/**
 * A cold start used to send its first requests before the saved session was
 * read. They went out with no token, 401'd, and the 401 rotated a refresh
 * token that was perfectly good — a wasted round trip and a needless rotation
 * on every launch that opened a screen directly. This drives the REAL client,
 * not a fake, because the bug is in how the two meet.
 */
describe('createAuthStore — a request made before the session is restored', () => {
  function realApi() {
    const seen: { path: string; auth?: string }[] = [];
    const api = new SuaApi('http://api', (async (url: string, init: RequestInit) => {
      seen.push({ path: url.replace('http://api', ''), auth: (init.headers as Record<string, string>).authorization });
      const ok = (init.headers as Record<string, string>).authorization === 'Bearer a';
      return { ok, status: ok ? 200 : 401, json: async () => ({ balanceMinor: 0 }) } as Response;
    }) as unknown as typeof fetch);
    return { api, seen };
  }

  it('waits for hydrate and sends the stored token, with no refresh', async () => {
    const { api, seen } = realApi();
    const useStore = createAuthStore(api, storageWith(TUTOR_SESSION), 'teacher');

    // The screen asks first; the root layout restores the session after.
    // Caught at once, so a regression fails the assertions below rather than
    // crashing the run on an unhandled rejection.
    const wallet = api.getWallet().catch((e: unknown) => e);
    await Promise.resolve();
    expect(seen).toEqual([]); // held, not sent bare
    await useStore.getState().hydrate();
    expect(await wallet).toEqual({ balanceMinor: 0 });

    expect(seen).toEqual([{ path: '/wallet/me', auth: 'Bearer a' }]);
  });

  it('lets requests go once hydrate fails, so a bad read never strands the app', async () => {
    const { api, seen } = realApi();
    const broken: TokenStorage = {
      ...storageWith(null),
      async load() {
        throw new Error('secure store unavailable');
      },
    };
    const useStore = createAuthStore(api, broken, 'teacher');
    const wallet = api.getWallet().catch((e) => e);
    await useStore.getState().hydrate();
    expect(await wallet).toBeInstanceOf(ApiError);
    expect(seen).toHaveLength(1);
  });

  it('gives up waiting rather than holding a request forever', async () => {
    const { api, seen } = realApi();
    createAuthStore(api, storageWith(TUTOR_SESSION), 'teacher');
    // Re-arm with a gate that never opens and a short bound.
    api.holdRequestsUntil(new Promise(() => undefined), 20);
    const wallet = await api.getWallet().catch((e) => e);
    expect(wallet).toBeInstanceOf(ApiError);
    expect(seen).toHaveLength(1);
  }, 2_000);
});

/**
 * The copy of the app's data kept on the phone (query/persist.ts). The store
 * decides WHEN it is used: restored before the first screen renders, started for
 * the account that is signed in, and wiped whenever a session ends or another
 * account signs in, so one person's data is never shown to the next.
 */
describe('createAuthStore — the copy kept on the phone', () => {
  function storeWithCache(stored: PersistedSession | null, opts: { failRestore?: boolean; refreshError?: unknown } = {}) {
    const events: string[] = [];
    let handler: (() => Promise<string | null>) | undefined;
    const api = {
      setToken: () => undefined,
      setUnauthorizedHandler: (h: () => Promise<string | null>) => {
        handler = h;
      },
      holdRequestsUntil: () => undefined,
      verifyOtp: async () => ({ accessToken: 'a2', refreshToken: 'r2', userId: 'u2', role: 'teacher', created: false }),
      refresh: async () => {
        throw opts.refreshError;
      },
      logout: async () => {
        events.push('server-logout');
      },
    } as unknown as SuaApi;
    // Records what the store looked like at each call, so order is pinned too.
    let read: () => { hydrated: boolean; session: PersistedSession | null } = () => ({ hydrated: false, session: null });
    const note = (name: string) => {
      const s = read();
      events.push(`${name}${s.hydrated ? '' : ' (before hydrated)'}${s.session ? '' : ' (signed out)'}`);
    };
    const cache = {
      restore: async (userId: string) => {
        note(`restore ${userId}`);
        if (opts.failRestore) throw new Error('disk full');
      },
      start: (userId: string) => note(`start ${userId}`),
      stop: () => note('stop'),
      wipe: async () => note('wipe'),
    };
    const useStore = createAuthStore(api, storageWith(stored), 'teacher', { cache });
    read = () => useStore.getState();
    return { useStore, events, run: () => handler!() };
  }

  it('restores and starts saving for the signed-in account before anything renders', async () => {
    const { useStore, events } = storeWithCache(TUTOR_SESSION);
    await useStore.getState().hydrate();
    // The session and `hydrated` are published together, after the restore, so
    // the first screen already has the copy when it renders.
    expect(events).toEqual([
      `restore ${TUTOR_SESSION.userId} (before hydrated) (signed out)`,
      `start ${TUTOR_SESSION.userId} (before hydrated) (signed out)`,
    ]);
    expect(useStore.getState().session?.userId).toBe(TUTOR_SESSION.userId);
  });

  it('wipes any copy when nobody is signed in', async () => {
    const { useStore, events } = storeWithCache(null);
    await useStore.getState().hydrate();
    expect(events).toEqual(['wipe (before hydrated) (signed out)']);
  });

  it('never signs anyone out over a cache that fails', async () => {
    const { useStore } = storeWithCache(TUTOR_SESSION, { failRestore: true });
    await useStore.getState().hydrate();
    expect(useStore.getState().hydrated).toBe(true);
    expect(useStore.getState().session?.userId).toBe(TUTOR_SESSION.userId);
  });

  it('wipes whatever was there before a sign-in, then saves for the new account', async () => {
    const { useStore, events } = storeWithCache(null);
    await useStore.getState().hydrate();
    events.length = 0;
    await useStore.getState().login('+233200000000', '123456');
    expect(events).toEqual(['wipe (signed out)', 'start u2 (signed out)']);
  });

  it('stops saving first and wipes only after the session has gone', async () => {
    const { useStore, events } = storeWithCache(TUTOR_SESSION);
    await useStore.getState().hydrate();
    events.length = 0;
    await useStore.getState().logout();
    expect(events).toEqual(['stop', 'server-logout', 'wipe (signed out)']);
  });

  it('wipes when the server refuses the session', async () => {
    const { useStore, events, run } = storeWithCache(TUTOR_SESSION, {
      refreshError: new ApiError(401, 'Refresh token has been revoked'),
    });
    await useStore.getState().hydrate();
    events.length = 0;
    await run();
    expect(events).toEqual(['wipe (signed out)']);
  });

  it('keeps the copy when the refresh merely failed to get an answer', async () => {
    const { useStore, events, run } = storeWithCache(TUTOR_SESSION, {
      refreshError: new ApiError(0, 'Request timed out'),
    });
    await useStore.getState().hydrate();
    events.length = 0;
    await run();
    expect(events).toEqual([]);
  });
});
