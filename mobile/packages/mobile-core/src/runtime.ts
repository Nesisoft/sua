import { QueryClient } from '@tanstack/react-query';
import { SuaApi } from './api/client';
import { createAuthStore, type AuthStore } from './auth/store';
import type { TokenStorage } from './auth/storage';

export interface Runtime {
  api: SuaApi;
  useAuth: AuthStore;
  queryClient: QueryClient;
}

/** Assemble the shared client runtime for an app (client + auth + query cache). */
export function createRuntime(baseUrl: string, storage: TokenStorage): Runtime {
  const api = new SuaApi(baseUrl);
  const useAuth = createAuthStore(api, storage);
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
  return { api, useAuth, queryClient };
}
