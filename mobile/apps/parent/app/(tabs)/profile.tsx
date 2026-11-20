import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertNote,
  Avatar,
  Badge,
  Button,
  Card,
  Divider,
  Field,
  H1,
  ListRow,
  LegalLinks,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  colors,
  fonts,
  getCurrentFix,
  qk,
  styles,
  useApi,
  useAuth,
  useConfirm,
  DataExportRow,
  DeleteAccountRow,
  WithdrawConsentRow,
  useParentProfile,
  useToast,
} from '@sua/mobile-core';
import { GEOHASH5_APPROX_KM, encodeGeohash } from '@sua/shared';
import { messageOf } from '../../src/errors';

export default function Profile() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const logout = useAuth((s) => s.logout);
  const profile = useParentProfile();

  const [form, setForm] = useState({ fullName: '', addressLine: '', city: '', region: '' });
  const [hydrated, setHydrated] = useState(false);
  const [locating, setLocating] = useState(false);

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

  const [editing, setEditing] = useState(false);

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
      setEditing(false);
      await qc.invalidateQueries({ queryKey: qk.parentProfile });
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  // The area is saved on its own, NOT with the form: it is set by a single tap,
  // and making it wait for "Save changes" is how a parent taps the button, sees
  // the area appear, leaves the screen and loses it.
  const saveArea = useMutation({
    mutationFn: (addressGeohash5: string) => api.updateParentProfile({ addressGeohash5 }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: qk.parentProfile });
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  async function useMyArea() {
    setLocating(true);
    try {
      const res = await getCurrentFix();
      if (!res.ok) {
        toast.error(
          res.reason === 'denied'
            ? 'Location permission is off \u2014 turn it on in your phone settings to use this.'
            : 'Couldn\u2019t read your location. Try again somewhere with a clearer signal.',
        );
        return;
      }
      // Deliberately NOT the 200m accuracy floor the lesson-location picker
      // enforces: that one sends a tutor to a door, this picks a ~5km cell, so
      // a coarse fix is still the right cell and refusing it would help nobody.
      await saveArea.mutateAsync(encodeGeohash(res.fix.latitude, res.fix.longitude));
      toast.success('Area saved \u2014 tutors now show how far away they are');
    } finally {
      setLocating(false);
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
    <Screen>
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

      {/* profile: read-only by default, Edit reveals the form */}
      <View style={styles.rowBetween}>
        <SectionTitle>Your details</SectionTitle>
        {!editing && (
          <Button title="Edit" tone="ghost" icon="pencil" compact full={false} onPress={() => setEditing(true)} />
        )}
      </View>
      {editing ? (
        <Card style={{ gap: 12 }}>
          <Field label="Full name" value={form.fullName} onChangeText={(v) => setForm((f) => ({ ...f, fullName: v }))} placeholder="Your name" />
          <Field label="Address" value={form.addressLine} onChangeText={(v) => setForm((f) => ({ ...f, addressLine: v }))} placeholder="Street / area" />
          <Field label="City / town" value={form.city} onChangeText={(v) => setForm((f) => ({ ...f, city: v }))} placeholder="e.g. Accra" />
          <Field label="Region" value={form.region} onChangeText={(v) => setForm((f) => ({ ...f, region: v }))} placeholder="e.g. Greater Accra" />
          <Muted style={{ fontSize: 12 }}>
            Your address is only ever used by Sua to reach you — tutors never see it. Matching uses
            the approximate area below.
          </Muted>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Button title="Cancel" tone="ghost" full={false} onPress={() => setEditing(false)} />
            <View style={{ flex: 1 }}>
              <Button title="Save changes" onPress={() => save.mutate()} loading={save.isPending} disabled={!hydrated} />
            </View>
          </View>
        </Card>
      ) : (
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          <DetailRow label="Full name" value={p?.fullName} />
          <Divider />
          <DetailRow label="Phone" value={p?.phoneE164} />
          <Divider />
          <DetailRow label="Address" value={p?.addressLine} />
          <Divider />
          <DetailRow label="City / town" value={p?.city} />
          <Divider />
          <DetailRow label="Region" value={p?.region} />
        </Card>
      )}

      {/* Its own section, not a form field: it is set by one tap and saved on
          its own, and it is the thing that makes distance appear in search. */}
      <SectionTitle>Your area</SectionTitle>
      <Card style={{ gap: 12 }}>
        <Muted>
          Tutors are shown with how far they are from here, nearest first. Sua stores a coarse
          ~{GEOHASH5_APPROX_KM}km area only — never your exact home. Where a tutor comes for an
          in-person lesson is a separate pin you set per arrangement.
        </Muted>
        {p?.addressGeohash5 ? (
          <View style={styles.rowBetween}>
            <Muted>Area set</Muted>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 14.5, color: colors.ink }}>
              ~{GEOHASH5_APPROX_KM}km around you
            </Text>
          </View>
        ) : (
          <AlertNote tone="warn" icon="map-marker-alert-outline">
            Set your area to see how far each tutor is — without it search can’t sort by distance.
          </AlertNote>
        )}
        <Button
          title={locating ? 'Finding you…' : p?.addressGeohash5 ? 'Update my area' : 'Use my current location'}
          tone="ghost"
          icon="crosshairs-gps"
          loading={locating || saveArea.isPending}
          disabled={locating || saveArea.isPending}
          onPress={() => void useMyArea()}
        />
      </Card>

      {/* account hub */}
      <SectionTitle>Account</SectionTitle>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <View style={{ paddingVertical: 6 }}>
          <ListRow icon="account-child" iconTone="brandSoft" title="Children" subtitle="Manage your wards + devices" onPress={() => router.push('/wards')} />
        </View>
        <Divider />
        <View style={{ paddingVertical: 6 }}>
          <ListRow icon="chart-line" iconTone="brandSoft" title="Progress reports" subtitle="Monthly summaries per child" onPress={() => router.push('/progress')} />
        </View>
        <Divider />
        <View style={{ paddingVertical: 6 }}>
          <ListRow icon="inbox" iconTone="brandSoft" title="Inbox" subtitle="Messages & alerts" onPress={() => router.push('/(tabs)/inbox')} />
        </View>
      </Card>

      <SectionTitle>Help</SectionTitle>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <View style={{ paddingVertical: 6 }}>
          <ListRow
            icon="lifebuoy"
            iconTone="brandSoft"
            title="Get help"
            subtitle="Contact Sua, or raise a concern"
            onPress={() => router.push('/help')}
          />
        </View>
      </Card>

      <LegalLinks onOpen={(type) => router.push(`/legal/${type}`)} />

      <SectionTitle>Privacy (Act 843)</SectionTitle>
      <Card>
        <DataExportRow />
        <Divider />
        <WithdrawConsentRow
          onDeleted={() => router.replace('/(auth)/login')}
          onGetHelp={() => router.push('/help')}
        />
        <Divider />
        <DeleteAccountRow
          onDeleted={() => router.replace('/(auth)/login')}
          onGetHelp={() => router.push('/help')}
        />
      </Card>

      <Button title="Sign out" tone="danger" icon="logout" onPress={signOut} />
      <Text style={{ textAlign: 'center', color: colors.faint, fontFamily: fonts.body, fontSize: 12 }}>
        {location ? `Sua · Parent · ${location}` : 'Sua · Parent'}
      </Text>
    </Screen>
  );
}

function DetailRow({ label, value }: { label: string; value?: string | null }) {
  return (
    <View style={[styles.rowBetween, { paddingVertical: 10 }]}>
      <Muted>{label}</Muted>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 14.5, color: value ? colors.ink : colors.faint, maxWidth: '60%', textAlign: 'right' }} numberOfLines={1}>
        {value || 'Not set'}
      </Text>
    </View>
  );
}
