import { create } from 'zustand';
import { roleAllowedForApp, wrongAppMessage, type AuthApp } from '@sua/shared';
import { ApiError, WRONG_APP_STATUS } from '../api/errors';
import type { AuthSession, Registration, SuaApi } from '../api/client';
import type { SessionCache } from '../query/persist';
import type { PersistedSession, TokenStorage } from './storage';

/**
 * Did the server actually turn this refresh down, as opposed to never answering?
 * 401 is a spent or revoked token; 403 is an account that is no longer active.
 * A timeout carries `NO_RESPONSE_STATUS`, and a 5xx is the server's problem, not
 * the session's.
 */
function refused(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.status === 401 || err.status === 403;
}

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
 *
 * `app` is the identity of the app this store is running inside — this package
 * is shared by Sua Parent and Sua Teacher, so it must be told which one. It
 * gates sign-in to accounts of the matching role. The server enforces the same
 * rule (that is the real boundary); the checks here are defence in depth for two
 * cases the server cannot cover: an older API that ignores the `app` field, and
 * a session already persisted on-device from before this rule existed.
 */
export interface AuthStoreOptions {
  /**
   * This phone's push token, if it registered one. Sent at sign-out so the
   * server stops delivering the account's notifications to this phone. It must
   * never hold sign-out up: it is raced against PUSH_TOKEN_DEADLINE_MS, and any
   * failure reads as "no token". The server then hands the phone over to the
   * next account that registers it, so a missed token is healed, not lost.
   */
  pushToken?: () => Promise<string | null>;
  /**
   * The copy of the app's data kept on the phone between launches (see
   * `query/persist.ts`). Restored before the app shows anything, so Home paints
   * from it; wiped whenever a session ends or a different account signs in, so
   * one person's data is never shown to the next.
   */
  cache?: SessionCache;
}

/** How long sign-out waits for this phone's push token before going without it. */
export const PUSH_TOKEN_DEADLINE_MS = 2_000;

/** The lookup's answer, or null if it fails, throws or is still thinking at the deadline. */
async function withinDeadline(lookup?: () => Promise<string | null>): Promise<string | null> {
  if (!lookup) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), PUSH_TOKEN_DEADLINE_MS);
  });
  try {
    // Promise.resolve().then(...) so a lookup that throws synchronously is a
    // rejection like any other, not an exception out of sign-out.
    const answer = Promise.resolve()
      .then(lookup)
      .catch(() => null);
    return await Promise.race([answer, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run a cache step without letting it fail the caller. Signing in, signing out
 * and launch must never break over a cache — the worst a cache can cost is one
 * slower launch.
 */
async function quietly(step?: () => Promise<void> | void): Promise<void> {
  try {
    await step?.();
  } catch {
    // see above
  }
}

export function createAuthStore(
  api: SuaApi,
  storage: TokenStorage,
  app: AuthApp,
  options: AuthStoreOptions = {},
) {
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

  // Requests wait for hydrate() to restore the saved session, so a screen that
  // fetches on a cold start sends the token instead of nothing (see
  // SuaApi.holdRequestsUntil). Armed HERE, at creation, not inside hydrate():
  // a child screen's first fetch can run before the root layout even calls it.
  let releaseRequests: () => void = () => undefined;
  api.holdRequestsUntil(
    new Promise<void>((resolve) => {
      releaseRequests = resolve;
    }),
  );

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
        } catch (err) {
          // Only a REFUSAL ends the session. A timeout, a dropped connection or a
          // 5xx means we do not know whether the token is still good — and the
          // server's rotation now reads the database to re-check the account's
          // status, so a transient blip there would otherwise sign every healthy
          // user out mid-task, losing whatever they were doing. Leave the session
          // in place: the next request retries, and a token that really is dead
          // is refused again and cleared then.
          if (!refused(err)) return null;
          await storage.clear();
          set({ session: null });
          api.setToken(undefined);
          await quietly(() => options.cache?.wipe());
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
          const [stored, welcomeSeen] = await Promise.all([storage.load(), storage.getFlag('welcomeSeen')]);
          // Evict a session belonging to another app. Devices that signed in
          // cross-app before this rule existed still hold a valid token, and it
          // would otherwise 403 on every screen with no way back to the login.
          let session = stored;
          if (session && !roleAllowedForApp(app, session.role)) {
            await storage.clear();
            session = null;
          }
          apply(session);
          // Before `hydrated`, so the first screen renders from the saved copy
          // rather than a skeleton. Bounded (RESTORE_DEADLINE_MS) because the
          // native splash waits for this.
          if (session) {
            const userId = session.userId;
            await quietly(() => options.cache?.restore(userId));
            await quietly(() => options.cache?.start(userId));
          } else {
            await quietly(() => options.cache?.wipe());
          }
          set({ session, welcomeSeen, hydrated: true });
        } catch {
          apply(null);
          await quietly(() => options.cache?.wipe());
          set({ session: null, hydrated: true });
        } finally {
          // After apply(), so a held request reads the restored token. In a
          // finally, so a failed read still lets the app's requests go out.
          releaseRequests();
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
        const s: AuthSession = await api.verifyOtp(phoneE164, code, registration, app);
        // Defence in depth: an API old enough to ignore `app` would happily
        // return a tutor's session to the Parent app. Drop it rather than
        // persisting a session this app can do nothing with. verifyOtp has
        // already installed the token, so clear it too.
        if (!roleAllowedForApp(app, s.role)) {
          api.setToken(undefined);
          throw new ApiError(WRONG_APP_STATUS, wrongAppMessage());
        }
        const session: PersistedSession = {
          accessToken: s.accessToken,
          refreshToken: s.refreshToken,
          userId: s.userId,
          role: s.role,
        };
        await storage.save(session);
        // Whatever the cache holds is from before this sign-in: the public
        // screens' data, or another account's. Neither belongs to this one.
        await quietly(() => options.cache?.wipe());
        apply(session);
        await quietly(() => options.cache?.start(session.userId));
        set({ session });
        return { created: s.created };
      },

      async logout() {
        // Nothing more is saved from the moment sign-out starts.
        await quietly(() => options.cache?.stop());
        const current = get().session;
        if (current) {
          // Which phone is signing out, so the server stops sending this
          // account's notifications to it.
          const pushToken = await withinDeadline(options.pushToken);
          try {
            await api.logout(current.refreshToken, pushToken ?? undefined);
          } catch {
            // best-effort server-side revocation
          }
        }
        await storage.clear();
        api.setToken(undefined);
        set({ session: null });
        // After the session is gone, so the signed-in screens have already
        // unmounted and nothing re-requests what is being emptied.
        await quietly(() => options.cache?.wipe());
      },
    };
  });

  return useStore;
}

export type AuthStore = ReturnType<typeof createAuthStore>;
