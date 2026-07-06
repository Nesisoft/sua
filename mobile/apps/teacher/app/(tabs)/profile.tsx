import { useState } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import {
  Button,
  Card,
  H2,
  Muted,
  Screen,
  StatusBadge,
  titleCase,
  useApi,
  useAuth,
  useProfile,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

export default function Profile() {
  const api = useApi();
  const logout = useAuth((s) => s.logout);
  const profile = useProfile();
  const [busy, setBusy] = useState(false);

  async function exportData() {
    setBusy(true);
    try {
      const data = await api.exportMyData();
      Alert.alert('Your data', `Export generated ${data.generatedAt}. Consents: ${data.consents.length}.`);
    } catch (err) {
      Alert.alert('Export failed', messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await logout();
    router.replace('/(auth)/login');
  }

  return (
    <Screen>
      <Card>
        <H2>{profile.data?.fullName ?? 'Your profile'}</H2>
        <Muted>{profile.data?.phoneE164 ?? ''}</Muted>
        {profile.data && (
          <StatusBadge status={titleCase(profile.data.verificationStatus)} tone={profile.data.verificationStatus === 'approved' ? 'approved' : 'pending'} />
        )}
      </Card>

      <Card>
        <H2>Privacy (Act 843)</H2>
        <Muted>Download a copy of the data Sua holds about you.</Muted>
        <Button title="Export my data" loading={busy} onPress={exportData} />
      </Card>

      <Button title="Sign out" onPress={signOut} />
    </Screen>
  );
}
