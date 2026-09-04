import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { AuthApp } from '@sua/shared';
import type { SuaApi } from './api/client';
import type { AuthStore } from './auth/store';
import { installRnQueryBridges } from './query/rn-bridges';
import type { Runtime } from './runtime';

interface CoreContextValue {
  api: SuaApi;
  useAuth: AuthStore;
  /** Which Sua app this tree is running inside. */
  app: AuthApp;
}

const CoreContext = createContext<CoreContextValue | null>(null);

/** Wrap the app root: provides the API client, auth store, and the query cache. */
export function SuaProvider({ runtime, children }: { runtime: Runtime; children: ReactNode }) {
  // Feed AppState/NetInfo into TanStack Query so foreground + reconnect refetch.
  useEffect(() => {
    installRnQueryBridges();
  }, []);
  return (
    <CoreContext.Provider value={{ api: runtime.api, useAuth: runtime.useAuth, app: runtime.app }}>
      <QueryClientProvider client={runtime.queryClient}>{children}</QueryClientProvider>
    </CoreContext.Provider>
  );
}

function useCore(): CoreContextValue {
  const ctx = useContext(CoreContext);
  if (!ctx) throw new Error('useCore must be used within a SuaProvider');
  return ctx;
}

export function useApi(): SuaApi {
  return useCore().api;
}

/** The app's auth store hook. Call with a selector, e.g. useAuth((s) => s.session). */
export function useAuth<T>(selector: (s: import('./auth/store').AuthState) => T): T {
  return useCore().useAuth(selector);
}

/** Which Sua app this is — for copy that must name itself (see AuthBrand). */
export function useAppKind(): AuthApp {
  return useCore().app;
}
