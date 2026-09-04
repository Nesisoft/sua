import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  AlertNote,
  Button,
  CheckCard,
  Field,
  H1,
  Label,
  AuthBrand,
  Muted,
  PhoneField,
  Screen,
  colors,
  fonts,
  isValidGhanaPhone,
  useAuth,
  useToast,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

export default function Register() {
  const params = useLocalSearchParams<{ phone?: string }>();
  const requestOtp = useAuth((s) => s.requestOtp);
  const login = useAuth((s) => s.login);
  const toast = useToast();

  const [stepCode, setStepCode] = useState(false);
  const [phone, setPhone] = useState(params.phone ? String(params.phone) : '+233');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Arrived from Login with a phone that has no account. The code we already
  // texted is still valid (the failed login verify does not consume it), so jump
  // straight to the code step and reuse it — no second OTP request, which would
  // otherwise hit the per-phone cooldown and strand the user.
  useEffect(() => {
    if (params.phone) setStepCode(true);
  }, []);

  async function send() {
    if (!isValidGhanaPhone(phone)) {
      setError('Enter a valid Ghana number.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await requestOtp(phone);
      setStepCode(true);
      toast.show('We sent a one-time code by SMS.');
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      // Real Act-843 consent — captured from the boxes, never hardcoded.
      const { created } = await login(phone, code, {
        role: 'teacher',
        fullName: name.trim(),
        acceptTerms: terms,
        acceptPrivacy: privacy,
      });
      // A brand-new teacher goes straight into the verification wizard.
      router.replace(created ? '/(onboarding)' : '/(tabs)');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen contentStyle={{ gap: 20 }}>
      <AuthBrand size={48} />

      {!stepCode ? (
        <>
          <View style={{ gap: 8 }}>
            <H1 style={{ fontSize: 32, lineHeight: 36 }}>Create your account</H1>
            <Muted style={{ fontSize: 15, lineHeight: 22 }}>
              Join Sua to teach verified families near you — we’ll text you a one-time code.
            </Muted>
          </View>
          <PhoneField label="Phone number" value={phone} onChangeText={setPhone} error={error} />
          <Button title="Send code" primary loading={busy} onPress={send} icon="arrow-right" />
          <Button title="Already have an account? Log in" tone="ghost" onPress={() => router.replace('/(auth)/login')} />
        </>
      ) : (
        <>
          <View style={{ gap: 8 }}>
            <H1 style={{ fontSize: 28 }}>Verify & set up</H1>
            <Muted style={{ fontSize: 15 }}>
              Code sent to <Text style={{ fontFamily: fonts.semibold, color: colors.ink }}>{phone}</Text>.
            </Muted>
          </View>
          <Field label="Verification code" value={code} onChangeText={setCode} keyboardType="number-pad" placeholder="123456" maxLength={8} />
          <Field label="Full name" value={name} onChangeText={setName} placeholder="As on your Ghana Card" />

          <Label>A quick consent (Act 843)</Label>
          <CheckCard
            title="Terms of Service"
            description="I agree to the platform terms governing bookings, payments and conduct."
            value={terms}
            onToggle={() => setTerms((v) => !v)}
          />
          {/* Agreeing to a document you cannot read is not informed consent
              under Act 843 — and both app stores reject it. */}
          <Button
            title="Read the Terms of Service"
            tone="ghost"
            compact
            icon="file-document-outline"
            onPress={() => router.push('/legal/terms')}
          />
          <CheckCard
            title="Privacy Policy"
            description="I understand how my data is stored, encrypted and retained."
            value={privacy}
            onToggle={() => setPrivacy((v) => !v)}
          />
          <Button
            title="Read the Privacy Policy"
            tone="ghost"
            compact
            icon="shield-lock-outline"
            onPress={() => router.push('/legal/privacy')}
          />
          <AlertNote tone="info" icon="lock">
            Your Ghana Card and documents are encrypted. You’ll complete identity verification after signing up.
          </AlertNote>
          {error ? <AlertNote tone="danger">{error}</AlertNote> : null}
          <Button
            title="Create account"
            primary
            loading={busy}
            disabled={!code || !name.trim() || !terms || !privacy}
            onPress={create}
          />
          <Button title="Change number" tone="ghost" disabled={busy} onPress={() => setStepCode(false)} />
        </>
      )}
    </Screen>
  );
}
