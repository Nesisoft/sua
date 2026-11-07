import { QueryClient } from '@tanstack/react-query';
import type { AuthApp } from '@sua/shared';
import { SuaApi } from './api/client';
import { createAuthStore, type AuthStore } from './auth/store';
import { currentPushToken } from './devices/push';
import type { TokenStorage } from './auth/storage';
import { applyAppTheme } from './theme';

export interface Runtime {
  api: SuaApi;
  useAuth: AuthStore;
  queryClient: QueryClient;
  /** Which Sua app this runtime belongs to. Gates sign-in to matching accounts. */
  app: AuthApp;
}

/**
 * Assemble the shared client runtime for an app (client + auth + query cache).
 *
 * `app` is mandatory: this package backs both Sua Parent and Sua Teacher, and
 * without it the auth store cannot tell which accounts belong here — which is
 * exactly how a tutor ended up able to sign in to the Parent app.
 */
export function createRuntime(baseUrl: string, storage: TokenStorage, app: AuthApp): Runtime {
  // Install this app's accent before anything renders. Each app's src/runtime.ts
  // calls createRuntime at module load, so this always precedes the first paint.
  applyAppTheme(app);
  const api = new SuaApi(baseUrl);
  // Sign-out names this phone's push token, so the server stops sending the
  // account's notifications to it.
  const useAuth = createAuthStore(api, storage, app, { pushToken: currentPushToken });
  const queryClient = new QueryClient({
    defaultOptions: {
      // refetchOnWindowFocus/Reconnect are driven by the RN bridges in
      // installRnQueryBridges() (AppState → focus, NetInfo → online); without
      // those they are inert in React Native. See query/rn-bridges.ts.
      queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: true, refetchOnReconnect: true },
      // Mutations must NEVER auto-retry. A request that timed out may still have
      // been processed by the server — replaying a booking, a check-in or a
      // payment would double it. This is TanStack's default; it is stated
      // explicitly because the money paths depend on it.
      mutations: { retry: 0 },
    },
  });
  return { api, useAuth, queryClient, app };
}
