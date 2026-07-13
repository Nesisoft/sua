import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import {
  AlertNote,
  Button,
  CheckCard,
  Field,
  H1,
  Label,
  Logo,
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

export default function Login() {
  const requestOtp = useAuth((s) => s.requestOtp);
  const login = useAuth((s) => s.login);
  const toast = useToast();

  const [stepCode, setStepCode] = useState(false);
  const [phone, setPhone] = useState('+233');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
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
    // Consent is only required to REGISTER a new account (the backend enforces
    // it there and ignores it for returning users). So don't block a returning
    // parent on the consent boxes — a genuinely new account that skips them gets
    // a clear error from the backend below. (Full Login/Register split is next.)
    setBusy(true);
    setError(null);
    try {
      await login(phone, code, { role: 'parent', fullName: name || undefined, acceptTerms: terms, acceptPrivacy: privacy });
      router.replace('/(tabs)');
    } catch (err) {
      setError(messageOf(err));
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
            <H1 style={{ fontSize: 34, lineHeight: 38 }}>Verified tutors,{'\n'}at your door.</H1>
            <Muted style={{ fontSize: 15, lineHeight: 22 }}>
              Every teacher on Sua is identity-checked, GES-mapped, and paid only for verified sessions.
            </Muted>
          </View>
          <PhoneField label="Phone number" value={phone} onChangeText={setPhone} error={error} />
          <Button title="Send code" primary loading={busy} onPress={send} icon="arrow-right" />
          <Muted style={{ textAlign: 'center', fontSize: 12.5, lineHeight: 18 }}>
            We’ll text a one-time code. By continuing you agree to Sua’s Terms & Privacy Policy.
          </Muted>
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
          <Field label="Your name (new accounts)" value={name} onChangeText={setName} placeholder="e.g. Mr. Mensah" />

          <Label>A quick consent (Act 843)</Label>
          <CheckCard
            title="Terms of Service"
            description="I agree to the platform terms governing bookings, payments and conduct."
            value={terms}
            onToggle={() => setTerms((v) => !v)}
          />
          <CheckCard
            title="Privacy Policy"
            description="I understand how my data is stored, encrypted and retained."
            value={privacy}
            onToggle={() => setPrivacy((v) => !v)}
          />
          <AlertNote tone="info" icon="lock">
            Ghana Card numbers and documents are encrypted. We store only a coarse area — never your home address.
          </AlertNote>
          {error ? <AlertNote tone="danger">{error}</AlertNote> : null}
          <Button title="Agree & continue" primary loading={busy} disabled={!code} onPress={verify} />
          <Button title="Change number" tone="ghost" disabled={busy} onPress={() => setStepCode(false)} />
        </>
      )}
    </Screen>
  );
}
