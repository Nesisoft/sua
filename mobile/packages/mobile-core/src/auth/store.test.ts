import { ApiError } from '../api/errors';
import type { AuthSession, SuaApi } from '../api/client';
import { createAuthStore } from './store';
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
