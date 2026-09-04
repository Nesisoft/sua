import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { ADMIN_ROLES, useApi, useAuth } from '@/lib/auth';
import { messageOf } from '@/lib/errors';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import suaWordmark from '@/assets/sua-wordmark.png';
import suaMark from '@/assets/sua-mark.png';

export function Login() {
  const api = useApi();
  const { login, signedOutReason, clearSignedOutReason } = useAuth();
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('+233');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendOtp() {
    setBusy(true);
    setError(null);
    clearSignedOutReason();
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
      // Defence in depth — the server already refuses a non-staff number here
      // (verifyOtp sends app: 'admin'). This catches an older API that ignores it.
      if (!ADMIN_ROLES.includes(session.role)) {
        setError('This phone is not an admin account.');
        return;
      }
      login(session);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <div className="mb-3 flex flex-col items-start gap-1.5">
            <img src={suaWordmark} alt="Sua" className="h-9 w-auto dark:hidden" />
            {/* The wordmark's letters are brand green; on the dark theme show the
                mark + text instead so it stays legible. */}
            <span className="hidden items-center gap-2.5 dark:flex">
              <img src={suaMark} alt="" className="size-9 object-contain" />
              <span className="font-display text-lg font-semibold">Sua</span>
            </span>
            <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Operations</span>
          </div>
          <CardTitle>Sign in</CardTitle>
          <CardDescription>Admin access — one-time code to your phone.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {step === 'phone' ? (
            <div className="space-y-2">
              <Label htmlFor="phone">Phone (E.164)</Label>
              <Input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+233241234567" />
              <Button className="w-full" onClick={sendOtp} disabled={busy}>
                {busy ? 'Sending…' : 'Send code'} <ArrowRight className="size-4" />
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="code">Verification code</Label>
              <Input id="code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code" inputMode="numeric" />
              <div className="flex gap-2">
                <Button className="flex-1" onClick={verify} disabled={busy}>
                  {busy ? 'Verifying…' : 'Verify & sign in'}
                </Button>
                <Button variant="outline" onClick={() => setStep('phone')} disabled={busy}>
                  Back
                </Button>
              </div>
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!error && signedOutReason && (
            <p className="text-sm text-muted-foreground">{signedOutReason}</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
