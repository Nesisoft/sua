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
  colors,
  fonts,
  isValidGhanaPhone,
  isWrongAppError,
  useAuth,
  useToast,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

export default function Login() {
  const requestOtp = useAuth((s) => s.requestOtp);
  const login = useAuth((s) => s.login);
  const toast = useToast();

  const [stepCode, setStepCode] = useState(false);
  const [phone, setPhone] = useState('+233');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [needsRegister, setNeedsRegister] = useState(false);
  const [wrongApp, setWrongApp] = useState(false);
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
    setNeedsRegister(false);
    setWrongApp(false);
    try {
      await login(phone, code); // no registration payload — existing users only
      router.replace('/(tabs)');
    } catch (err) {
      const msg = messageOf(err);
      // The number belongs to a different Sua app — say so plainly rather than
      // showing a bare 403. (Guarded server-side; this is just the copy.)
      if (isWrongAppError(err)) {
        setWrongApp(true);
        setError(msg);
      } else if (/registration requires/i.test(msg)) {
        // A phone with no account can't log in — send them to Register instead.
        setNeedsRegister(true);
        setError('We couldn’t find an account for this number.');
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen contentStyle={{ gap: 20 }}>
      <Logo size={48} wordmark />

      {!stepCode ? (
        <>
          <View style={{ gap: 8 }}>
            <H1 style={{ fontSize: 32, lineHeight: 36 }}>Welcome back</H1>
            <Muted style={{ fontSize: 15, lineHeight: 22 }}>
              Log in with your phone number — we’ll text you a one-time code.
            </Muted>
          </View>
          <PhoneField label="Phone number" value={phone} onChangeText={setPhone} error={error} />
          <Button title="Send code" primary loading={busy} onPress={send} icon="arrow-right" />
          <Button title="New to Sua? Create an account" tone="ghost" onPress={() => router.push('/(auth)/register')} />
        </>
      ) : (
        <>
          <View style={{ gap: 8 }}>
            <H1 style={{ fontSize: 30 }}>Enter your code</H1>
            <Muted style={{ fontSize: 15 }}>
              Sent to <Text style={{ fontFamily: fonts.semibold, color: colors.ink }}>{phone}</Text>.
            </Muted>
          </View>
          <Field label="Verification code" value={code} onChangeText={setCode} keyboardType="number-pad" placeholder="123456" maxLength={8} />
          {error ? (
            <AlertNote
              tone={needsRegister || wrongApp ? 'info' : 'danger'}
              icon={wrongApp ? 'cellphone-arrow-down' : needsRegister ? 'account-plus' : 'alert-circle'}
            >
              {/* The server's message is deliberately role-blind, so it can't say
                  which app to use. This static hint is client copy — it names both
                  apps without revealing which one this number belongs to. */}
              {wrongApp ? `${error} Sua Parent is for families; Sua Teacher is for tutors.` : error}
            </AlertNote>
          ) : null}
          {needsRegister ? (
            <Button
              title="Create an account"
              primary
              icon="arrow-right"
              onPress={() => router.replace({ pathname: '/(auth)/register', params: { phone } })}
            />
          ) : wrongApp ? null : (
            <Button title="Log in" primary loading={busy} disabled={!code} onPress={verify} />
          )}
          <Button
            title="Change number"
            tone="ghost"
            disabled={busy}
            onPress={() => {
              setStepCode(false);
              setNeedsRegister(false);
              setWrongApp(false);
              setError(null);
            }}
          />
        </>
      )}
    </Screen>
  );
}
