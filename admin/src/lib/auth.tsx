import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { SuaAdminApi, type AuthSession } from '@/api';
import { API_BASE_URL } from '@/config';

const STORAGE_KEY = 'sua.admin.session';

interface AuthContextValue {
  session: AuthSession | null;
  api: SuaAdminApi;
  login: (session: AuthSession) => void;
  logout: (reason?: string) => void;
  /** Set when the session ended on its own (expiry) rather than by choice. */
  signedOutReason: string | null;
  clearSignedOutReason: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Staff roles admitted to the operations console. */
export const ADMIN_ROLES = ['admin', 'super_admin'];

function loadSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const session = raw ? (JSON.parse(raw) as AuthSession) : null;
    // Drop a stored session that isn't staff. Login refuses these, but a session
    // persisted before that check existed would otherwise rehydrate into a shell
    // whose every /admin/* call 403s, with no obvious way back to the sign-in.
    if (session && !ADMIN_ROLES.includes(session.role)) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(loadSession);
  const [signedOutReason, setSignedOutReason] = useState<string | null>(null);

  // The live session, readable from the refresh handler without re-creating the
  // client on every rotation (which would remount every query in the console).
  const sessionRef = useRef<AuthSession | null>(session);
  sessionRef.current = session;

  // Shared in-flight rotation. The console fires several queries per screen, so
  // an expired token 401s them together; each rotating the same refresh token
  // would trip the server's reuse detection and sign the operator out.
  const refreshInFlight = useRef<Promise<string | null> | null>(null);

  const persist = useCallback((next: AuthSession | null) => {
    if (next) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  // Built once. Rotations mutate the client's token in place rather than
  // producing a new client, so in-flight screens keep working.
  const api = useMemo(() => {
    const client = new SuaAdminApi(API_BASE_URL, undefined, sessionRef.current?.accessToken);
    client.setUnauthorizedHandler(() => {
      if (refreshInFlight.current) return refreshInFlight.current;
      const run = (async (): Promise<string | null> => {
        const current = sessionRef.current;
        if (!current?.refreshToken) return null;
        try {
          const rotated = await client.refresh(current.refreshToken);
          const next: AuthSession = { ...current, ...rotated };
          persist(next);
          sessionRef.current = next;
          setSession(next);
          return next.accessToken;
        } catch {
          persist(null);
          sessionRef.current = null;
          setSession(null);
          client.setToken(undefined);
          setSignedOutReason('Your session expired. Please sign in again.');
          return null;
        }
      })();
      refreshInFlight.current = run.finally(() => {
        refreshInFlight.current = null;
      });
      return refreshInFlight.current;
    });
    return client;
  }, [persist]);

  const login = useCallback(
    (next: AuthSession) => {
      persist(next);
      sessionRef.current = next;
      setSignedOutReason(null);
      api.setToken(next.accessToken);
      setSession(next);
    },
    [api, persist],
  );

  const logout = useCallback(
    (reason?: string) => {
      persist(null);
      sessionRef.current = null;
      api.setToken(undefined);
      setSignedOutReason(reason ?? null);
      setSession(null);
    },
    [api, persist],
  );

  const clearSignedOutReason = useCallback(() => setSignedOutReason(null), []);

  const value = useMemo(
    () => ({ session, api, login, logout, signedOutReason, clearSignedOutReason }),
    [session, api, login, logout, signedOutReason, clearSignedOutReason],
  );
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
