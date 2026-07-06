import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import {
  ApiError,
  Button,
  Card,
  Checkbox,
  ErrorText,
  Field,
  H1,
  Muted,
  Screen,
  isValidGhanaPhone,
  useAuth,
} from '@sua/mobile-core';

function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Something went wrong';
}

export default function Login() {
  const requestOtp = useAuth((s) => s.requestOtp);
  const login = useAuth((s) => s.login);

  const [stepCode, setStepCode] = useState(false);
  const [phone, setPhone] = useState('+233');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send() {
    if (!isValidGhanaPhone(phone)) return setError('Enter a Ghana number in +233 format.');
    setBusy(true);
    setError(null);
    try {
      await requestOtp(phone);
      setStepCode(true);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!terms || !privacy) return setError('Please accept the Terms and Privacy Policy.');
    setBusy(true);
    setError(null);
    try {
      await login(phone, code, { role: 'parent', fullName: name || undefined, acceptTerms: terms, acceptPrivacy: privacy });
      router.replace('/home');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <View style={{ height: 48 }} />
      <Card>
        <H1>Find a verified tutor</H1>
        <Muted>Sign in with your phone number.</Muted>
        {!stepCode ? (
          <>
            <Field label="Phone (+233…)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoCapitalize="none" />
            <Button title="Send code" primary loading={busy} onPress={send} />
          </>
        ) : (
          <>
            <Field label="Full name" value={name} onChangeText={setName} />
            <Field label="Verification code" value={code} onChangeText={setCode} keyboardType="number-pad" />
            <Checkbox label="I accept the Terms of Service" value={terms} onToggle={() => setTerms(!terms)} />
            <Checkbox label="I accept the Privacy Policy" value={privacy} onToggle={() => setPrivacy(!privacy)} />
            <Button title="Verify & continue" primary loading={busy} onPress={verify} />
            <Button title="Back" onPress={() => setStepCode(false)} disabled={busy} />
          </>
        )}
        <ErrorText>{error}</ErrorText>
      </Card>
    </Screen>
  );
}
