import { useMemo, useState } from 'react';
import { ApiError, SuaAdminApi, type AuthSession } from './api';
import { API_BASE_URL } from './config';
import { TeacherDetail } from './TeacherDetail';
import { VerificationQueue } from './VerificationQueue';

export function App() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [selectedTeacherId, setSelectedTeacherId] = useState<string | null>(null);

  const api = useMemo(
    () => new SuaAdminApi(API_BASE_URL, undefined, session?.accessToken),
    [session],
  );

  if (!session) {
    return <Login api={api} onLogin={setSession} />;
  }

  return (
    <>
      <header className="app-header">
        <h1>Sua — Verification Console</h1>
        <div className="row">
          <span>{session.fullName ?? session.role}</span>
          <button onClick={() => setSession(null)}>Sign out</button>
        </div>
      </header>
      <div className="container">
        {selectedTeacherId ? (
          <TeacherDetail
            api={api}
            teacherId={selectedTeacherId}
            onBack={() => setSelectedTeacherId(null)}
          />
        ) : (
          <VerificationQueue api={api} onOpen={setSelectedTeacherId} />
        )}
      </div>
    </>
  );
}

function Login({ api, onLogin }: { api: SuaAdminApi; onLogin: (s: AuthSession) => void }) {
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('+233');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendOtp() {
    setBusy(true);
    setError(null);
    try {
      await api.requestOtp(phone);
      setStep('code');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError(null);
    try {
      const session = await api.verifyOtp(phone, code);
      if (session.role !== 'admin' && session.role !== 'super_admin') {
        setError('This phone is not an admin account.');
        return;
      }
      onLogin(session);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: 420 }}>
      <div className="card">
        <h1>Sua Admin</h1>
        <p className="muted">Sign in with your admin phone number.</p>
        {step === 'phone' ? (
          <div className="field">
            <label htmlFor="phone">Phone (E.164)</label>
            <input
              id="phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+233241234567"
            />
            <div style={{ marginTop: '0.75rem' }}>
              <button className="primary" onClick={sendOtp} disabled={busy}>
                {busy ? 'Sending…' : 'Send code'}
              </button>
            </div>
          </div>
        ) : (
          <div className="field">
            <label htmlFor="code">Verification code</label>
            <input
              id="code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="6-digit code"
              inputMode="numeric"
            />
            <div className="row" style={{ marginTop: '0.75rem' }}>
              <button className="primary" onClick={verify} disabled={busy}>
                {busy ? 'Verifying…' : 'Verify & sign in'}
              </button>
              <button onClick={() => setStep('phone')} disabled={busy}>
                Back
              </button>
            </div>
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}

export function messageOf(err: unknown): string {
  if (err instanceof ApiError) {
    return err.message;
  }
  return err instanceof Error ? err.message : 'Something went wrong';
}
