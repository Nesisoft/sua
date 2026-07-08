import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { SuaAdminApi, type AuthSession } from '@/api';
import { API_BASE_URL } from '@/config';

const STORAGE_KEY = 'sua.admin.session';

interface AuthContextValue {
  session: AuthSession | null;
  api: SuaAdminApi;
  login: (session: AuthSession) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function loadSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AuthSession) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(loadSession);

  const api = useMemo(() => new SuaAdminApi(API_BASE_URL, undefined, session?.accessToken), [session]);

  const login = useCallback((next: AuthSession) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setSession(next);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setSession(null);
  }, []);

  const value = useMemo(() => ({ session, api, login, logout }), [session, api, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

/** The authenticated admin API client. */
export function useApi(): SuaAdminApi {
  return useAuth().api;
}
