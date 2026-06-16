import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { ApiError, SuaApi, type AuthSession } from './src/api';
import { API_BASE_URL } from './src/config';
import { isValidGhanaPhone } from './src/onboarding';
import { TeacherOnboarding } from './src/TeacherOnboarding';
import { colors, styles } from './src/theme';

export default function App() {
  const api = useMemo(() => new SuaApi(API_BASE_URL), []);
  const [session, setSession] = useState<AuthSession | null>(null);

  if (!session) {
    return (
      <View style={styles.screen}>
        <Login api={api} onLogin={setSession} />
        <StatusBar style="dark" />
      </View>
    );
  }

  return (
    <>
      <TeacherOnboarding
        api={api}
        onSignOut={() => {
          api.setToken(undefined);
          setSession(null);
        }}
      />
      <StatusBar style="light" />
    </>
  );
}

function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Something went wrong';
}

function Login({ api, onLogin }: { api: SuaApi; onLogin: (s: AuthSession) => void }) {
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
      setError('Enter a Ghana number in +233 format.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.requestOtp(phone);
      setStepCode(true);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!terms || !privacy) {
      setError('Please accept the Terms and Privacy Policy to continue.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await api.verifyOtp(phone, code, {
        fullName: name || undefined,
        acceptTerms: terms,
        acceptPrivacy: privacy,
      });
      onLogin(session);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: 80 }]}>
      <View style={styles.card}>
        <Text style={styles.h2}>Teach with Sua</Text>
        <Text style={styles.muted}>Sign in with your phone number to get started.</Text>

        {!stepCode ? (
          <>
            <Text style={styles.label}>Phone (+233…)</Text>
            <TextInput
              style={styles.input}
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              autoCapitalize="none"
            />
            <Pressable
              style={[styles.btn, styles.btnPrimary, busy && styles.btnDisabled]}
              onPress={send}
              disabled={busy}
            >
              <Text style={styles.btnTextPrimary}>{busy ? 'Sending…' : 'Send code'}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.label}>Full name</Text>
            <TextInput style={styles.input} value={name} onChangeText={setName} />
            <Text style={styles.label}>Verification code</Text>
            <TextInput
              style={styles.input}
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
            />
            <Consent label="I accept the Terms of Service" value={terms} onToggle={() => setTerms(!terms)} />
            <Consent
              label="I accept the Privacy Policy"
              value={privacy}
              onToggle={() => setPrivacy(!privacy)}
            />
            <Pressable
              style={[styles.btn, styles.btnPrimary, busy && styles.btnDisabled]}
              onPress={verify}
              disabled={busy}
            >
              <Text style={styles.btnTextPrimary}>{busy ? 'Verifying…' : 'Verify & continue'}</Text>
            </Pressable>
            <Pressable style={styles.btn} onPress={() => setStepCode(false)} disabled={busy}>
              <Text style={styles.btnText}>Back</Text>
            </Pressable>
          </>
        )}
        {error && <Text style={styles.error}>{error}</Text>}
      </View>
    </ScrollView>
  );
}

function Consent({ label, value, onToggle }: { label: string; value: boolean; onToggle: () => void }) {
  return (
    <Pressable style={styles.checkItem} onPress={onToggle}>
      <Text style={{ color: value ? colors.brand : colors.muted, fontSize: 18 }}>
        {value ? '☑' : '☐'}
      </Text>
      <Text style={styles.muted}>{label}</Text>
    </Pressable>
  );
}
