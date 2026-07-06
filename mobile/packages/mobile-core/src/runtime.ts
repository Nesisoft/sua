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
      queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
    },
  });
  return { api, useAuth, queryClient };
}
