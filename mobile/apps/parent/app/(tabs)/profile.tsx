import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Field,
  H1,
  ListRow,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  colors,
  fonts,
  qk,
  styles,
  useApi,
  useAuth,
  useConfirm,
  useParentProfile,
  useToast,
} from '@sua/mobile-core';
import { messageOf } from '../../src/errors';

export default function Profile() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const logout = useAuth((s) => s.logout);
  const profile = useParentProfile();
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({ fullName: '', addressLine: '', city: '', region: '' });
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (profile.data && !hydrated) {
      setForm({
        fullName: profile.data.fullName ?? '',
        addressLine: profile.data.addressLine ?? '',
        city: profile.data.city ?? '',
        region: profile.data.region ?? '',
      });
      setHydrated(true);
    }
  }, [profile.data, hydrated]);

  const save = useMutation({
    mutationFn: () =>
      api.updateParentProfile({
        fullName: form.fullName.trim() || undefined,
        addressLine: form.addressLine.trim() || undefined,
        city: form.city.trim() || undefined,
        region: form.region.trim() || undefined,
      }),
    onSuccess: async () => {
      toast.success('Profile saved');
      await qc.invalidateQueries({ queryKey: qk.parentProfile });
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  async function exportData() {
    setBusy(true);
    try {
      const data = await api.exportMyData();
      toast.success(`Export ready · ${data.consents.length} consents on file`);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    const ok = await confirm({
      title: 'Sign out?',
      message: 'You’ll need your phone number to sign back in.',
      confirmLabel: 'Sign out',
      danger: true,
    });
    if (!ok) return;
    await logout();
    router.replace('/(auth)/login');
  }

  if (profile.isLoading) {
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  }
  const p = profile.data;
  const location = [p?.city, p?.region].filter(Boolean).join(', ');

  return (
    <Screen contentStyle={{ paddingTop: 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Avatar name={p?.fullName} size={68} />
        <View style={{ flex: 1, gap: 2 }}>
          <H1 style={{ fontSize: 24 }}>{p?.fullName ?? 'Your profile'}</H1>
          <Muted>{p?.phoneE164 ?? ''}</Muted>
        </View>
      </View>

      <View style={styles.row}>
        <Badge label="Family account" icon="account-group" tone="brand" />
        <Badge label="Escrow protected" icon="shield-check" tone="brand" />
      </View>

      {/* editable profile */}
      <SectionTitle>Your details</SectionTitle>
      <Card style={{ gap: 12 }}>
        <Field label="Full name" value={form.fullName} onChangeText={(v) => setForm((f) => ({ ...f, fullName: v }))} placeholder="Your name" />
        <Field label="Address" value={form.addressLine} onChangeText={(v) => setForm((f) => ({ ...f, addressLine: v }))} placeholder="Street / area" />
        <Field label="City / town" value={form.city} onChangeText={(v) => setForm((f) => ({ ...f, city: v }))} placeholder="e.g. Accra" />
        <Field label="Region" value={form.region} onChangeText={(v) => setForm((f) => ({ ...f, region: v }))} placeholder="e.g. Greater Accra" />
        <Muted style={{ fontSize: 12 }}>
          Only a coarse (~5 km) area is stored for matching — never your exact home location.
        </Muted>
        <Button
          title="Save changes"
          onPress={() => save.mutate()}
          loading={save.isPending}
          disabled={!hydrated}
        />
      </Card>

      {/* account hub */}
      <SectionTitle>Account</SectionTitle>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <ListRow icon="account-child" iconTone="brandSoft" title="Children" subtitle="Manage your wards + devices" onPress={() => router.push('/wards')} />
        <ListRow icon="chart-line" iconTone="brandSoft" title="Progress reports" subtitle="Monthly summaries per child" onPress={() => router.push('/progress')} />
        <ListRow icon="scale-balance" iconTone="brandSoft" title="Disputes & refunds" subtitle="Report or track a session issue" onPress={() => router.push('/disputes')} />
        <ListRow icon="bell-outline" iconTone="brandSoft" title="Notifications" onPress={() => router.push('/notifications')} />
      </Card>

      <SectionTitle>Privacy (Act 843)</SectionTitle>
      <Card>
        <ListRow
          icon="download"
          iconTone="brandSoft"
          title="Export my data"
          subtitle="Download everything Sua holds about you"
          right={<Button title="Export" tone="ghost" compact full={false} loading={busy} onPress={exportData} />}
        />
      </Card>

      <Button title="Sign out" tone="danger" icon="logout" onPress={signOut} />
      <Text style={{ textAlign: 'center', color: colors.faint, fontFamily: fonts.body, fontSize: 12 }}>
        {location ? `Sua · Parent · ${location}` : 'Sua · Parent'}
      </Text>
    </Screen>
  );
}
