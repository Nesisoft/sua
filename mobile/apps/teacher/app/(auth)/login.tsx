import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import {
  AlertNote,
  Button,
  Field,
  H1,
  Logo,
  Muted,
  PhoneField,
  Screen,
  Segmented,
  colors,
  fonts,
  isValidGhanaPhone,
  useAuth,
  useToast,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

export default function Login() {
  const requestOtp = useAuth((s) => s.requestOtp);
  const login = useAuth((s) => s.login);
  const toast = useToast();

  const [role, setRole] = useState<'teacher' | 'parent'>('teacher');
  const [stepCode, setStepCode] = useState(false);
  const [phone, setPhone] = useState('+233');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  async function verify() {
    setBusy(true);
    setError(null);
    try {
      await login(phone, code, {
        role: 'teacher',
        fullName: name || undefined,
        acceptTerms: true,
        acceptPrivacy: true,
      });
      router.replace('/(tabs)');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen contentStyle={{ paddingTop: 48, gap: 20 }}>
      <Logo size={48} wordmark />

      {!stepCode ? (
        <>
          <View style={{ gap: 8 }}>
            <H1 style={{ fontSize: 34, lineHeight: 38 }}>Teach. Verified.{'\n'}Get paid.</H1>
            <Muted style={{ fontSize: 15, lineHeight: 22 }}>
              Get verified once, teach families near you, and get paid for every verified session.
            </Muted>
          </View>

          <Segmented
            value={role}
            onChange={setRole}
            options={[
              { value: 'teacher', label: "I'm a teacher" },
              { value: 'parent', label: "I'm a parent" },
            ]}
          />

          {role === 'parent' ? (
            <AlertNote tone="info" icon="cellphone-arrow-down">
              Parents sign up in the <Text style={{ fontFamily: fonts.semibold }}>Sua Parent</Text> app. Switch back to
              “I’m a teacher” to continue here.
            </AlertNote>
          ) : (
            <>
              <PhoneField label="Phone number" value={phone} onChangeText={setPhone} error={error} />
              <Button title="Send code" primary loading={busy} onPress={send} icon="arrow-right" />
              <Muted style={{ textAlign: 'center', fontSize: 12.5, lineHeight: 18 }}>
                We’ll text a one-time code. By continuing you agree to Sua’s Terms & Privacy Policy.
              </Muted>
            </>
          )}
        </>
      ) : (
        <>
          <View style={{ gap: 8 }}>
            <H1 style={{ fontSize: 30 }}>Enter your code</H1>
            <Muted style={{ fontSize: 15 }}>
              Sent to <Text style={{ fontFamily: fonts.semibold, color: colors.ink }}>{phone}</Text>.
            </Muted>
          </View>
          <Field
            label="Verification code"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            placeholder="123456"
            maxLength={8}
          />
          <Field label="Full name (new teachers)" value={name} onChangeText={setName} placeholder="As on your Ghana Card" />
          {error ? <AlertNote tone="danger">{error}</AlertNote> : null}
          <Button title="Verify & continue" primary loading={busy} disabled={!code} onPress={verify} />
          <Button title="Change number" tone="ghost" disabled={busy} onPress={() => setStepCode(false)} />
        </>
      )}
    </Screen>
  );
}
