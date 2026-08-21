import { create } from 'zustand';
import type { AuthSession, Registration, SuaApi } from '../api/client';
import type { PersistedSession, TokenStorage } from './storage';

export interface AuthState {
  session: PersistedSession | null;
  hydrated: boolean;
  /** Whether the first-run welcome carousel has been seen (gates the entry route). */
  welcomeSeen: boolean;
  hydrate: () => Promise<void>;
  markWelcomeSeen: () => Promise<void>;
  /** Resolves with `created:true` when a brand-new account was registered. */
  login: (phoneE164: string, code: string, registration?: Registration) => Promise<{ created: boolean }>;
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

  /**
   * In-flight refresh, shared by every caller that 401s at the same moment.
   *
   * A screen fires many requests in parallel, so an expired access token 401s
   * them all together. Without this they each rotate the SAME refresh token —
   * the server's reuse detection lets the first win and rejects the rest, which
   * then clear the session and sign the user out mid-use. Every spurious logout
   * also costs an SMS OTP against a per-day cap, so this is not just an
   * annoyance.
   */
  let refreshInFlight: Promise<string | null> | null = null;

  const useStore = create<AuthState>((set, get) => {
    // Refresh handler: rotate tokens on a 401; persist the new pair or log out.
    api.setUnauthorizedHandler(() => {
      if (refreshInFlight) return refreshInFlight;
      const run = (async (): Promise<string | null> => {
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
      })();
      // Cleared only after the rotation settles, so late 401s join this attempt
      // rather than starting a competing one.
      refreshInFlight = run.finally(() => {
        refreshInFlight = null;
      });
      return refreshInFlight;
    });

    return {
      session: null,
      hydrated: false,
      welcomeSeen: false,

      /**
       * Restore the persisted session. MUST always end with `hydrated: true`,
       * even on failure: the native splash is held until hydration completes, so
       * a throw here would strand the user on the splash forever. A failed read
       * (e.g. secure-store unavailable / corrupt) degrades to "logged out".
       */
      async hydrate() {
        try {
          const [session, welcomeSeen] = await Promise.all([storage.load(), storage.getFlag('welcomeSeen')]);
          apply(session);
          set({ session, welcomeSeen, hydrated: true });
        } catch {
          apply(null);
          set({ session: null, hydrated: true });
        }
      },

      async markWelcomeSeen() {
        await storage.setFlag('welcomeSeen');
        set({ welcomeSeen: true });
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
        return { created: s.created };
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
