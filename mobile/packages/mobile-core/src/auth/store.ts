import { create } from 'zustand';
import type { AuthSession, Registration, SuaApi } from '../api/client';
import type { PersistedSession, TokenStorage } from './storage';

export interface AuthState {
  session: PersistedSession | null;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  login: (phoneE164: string, code: string, registration?: Registration) => Promise<void>;
  requestOtp: (phoneE164: string) => Promise<void>;
  logout: () => Promise<void>;
}

/**
 * Session store shared by both apps. Persists tokens via the injected
 * TokenStorage, wires the access token into SuaApi, and installs a refresh
 * handler so a 401 silently rotates the token (reuse-detected server-side).
 */
export function createAuthStore(api: SuaApi, storage: TokenStorage) {
  const apply = (session: PersistedSession | null) => {
    api.setToken(session?.accessToken);
  };

  const useStore = create<AuthState>((set, get) => {
    // Refresh handler: rotate tokens on a 401; persist the new pair or log out.
    api.setUnauthorizedHandler(async () => {
      const current = get().session;
      if (!current) return null;
      try {
        const rotated = await api.refresh(current.refreshToken);
        const next: PersistedSession = { ...current, ...rotated };
        await storage.save(next);
        set({ session: next });
        return next.accessToken;
      } catch {
        await storage.clear();
        set({ session: null });
        api.setToken(undefined);
        return null;
      }
    });

    return {
      session: null,
      hydrated: false,

      async hydrate() {
        const session = await storage.load();
        apply(session);
        set({ session, hydrated: true });
      },

      async requestOtp(phoneE164: string) {
        await api.requestOtp(phoneE164);
      },

      async login(phoneE164, code, registration) {
        const s: AuthSession = await api.verifyOtp(phoneE164, code, registration);
        const session: PersistedSession = {
          accessToken: s.accessToken,
          refreshToken: s.refreshToken,
          userId: s.userId,
          role: s.role,
        };
        await storage.save(session);
        apply(session);
        set({ session });
      },

      async logout() {
        const current = get().session;
        if (current) {
          try {
            await api.logout(current.refreshToken);
          } catch {
            // best-effort server-side revocation
          }
        }
        await storage.clear();
        api.setToken(undefined);
        set({ session: null });
      },
    };
  });

  return useStore;
}

export type AuthStore = ReturnType<typeof createAuthStore>;
