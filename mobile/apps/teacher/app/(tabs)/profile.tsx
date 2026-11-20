import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Divider,
  H1,
  ListRow,
  LegalLinks,
  Loading,
  money,
  Muted,
  ProfilePhotoCard,
  ReportWelfareConcernButton,
  Screen,
  SectionTitle,
  Toggle,
  colors,
  blocksDiscovery,
  discoveryBlockers,
  fonts,
  qk,
  styles,
  useApi,
  useAuth,
  useConfirm,
  DataExportRow,
  DeleteAccountRow,
  WithdrawConsentRow,
  usePayoutPreference,
  useProfile,
  useToast,
  visibilityHint,
} from '@sua/mobile-core';
import type { BadgeType } from '@sua/shared';
import { messageOf } from '../../src/errors';
import { FIX_ROUTE } from '../../src/visibility-routes';

const BADGE_LABEL: Record<BadgeType, string> = {
  verified: 'Verified',
  ges_licensed: 'GES Licensed',
  school_verified: 'School-Verified',
  community_referred: 'Community-Referred',
};

export default function Profile() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const logout = useAuth((s) => s.logout);
  const profile = useProfile();
  const pref = usePayoutPreference();

  const availability = useMutation({
    mutationFn: (next: boolean) => api.setAvailability(next),
    onSuccess: async (_d, next) => {
      toast.show(next ? 'You’re live for new bookings' : 'Paused — you won’t appear in search');
      await qc.invalidateQueries({ queryKey: qk.profile });
    },
    onError: (err) => toast.error(messageOf(err)),
  });

  if (profile.isLoading) return <Screen><Loading /></Screen>;
  const p = profile.data;
  const approved = p?.verificationStatus === 'approved';
  const subjects = (p?.subjects ?? []).map((s) => s.subjectName).join(' · ');
  const levelSummary = (p?.levels ?? []).length
    ? (p?.levels ?? []).map((l) => `${l.levelCode} ${money(l.hourlyRateMinor)}/hr`).join(' · ')
    : 'Not set';
  const momo = pref.data?.momoNumber;
  const windowCount = (p?.availabilityWindows ?? []).length;
  // Same source of truth as the Home card, so the two screens can never disagree
  // about whether this tutor is discoverable. A self-pause is excluded here — the
  // toggle below already states it, in the place you'd change it.
  const visibility = visibilityHint(discoveryBlockers(p).filter((b) => b !== 'not_approved'));
  const setupGap = visibility && !visibility.deliberate ? visibility : null;
  // Same map Home uses, so the two screens can't send a tutor to different
  // places for the same gap.
  const gapRoute = setupGap ? FIX_ROUTE[setupGap.primary] : '/(tabs)/profile';


  async function signOut() {
    const ok = await confirm({ title: 'Sign out?', message: 'You’ll need your phone number to sign back in.', confirmLabel: 'Sign out', danger: true });
    if (!ok) return;
    await logout();
    router.replace('/(auth)/login');
  }

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Avatar name={p?.fullName} uri={p?.photoUrl} size={68} />
        <View style={{ flex: 1, gap: 2 }}>
          <H1 style={{ fontSize: 24 }}>{p?.fullName ?? 'Your profile'}</H1>
          <Muted>{subjects || p?.phoneE164 || ''}</Muted>
        </View>
      </View>

      {(p?.badges?.length ?? 0) > 0 && (
        <View style={styles.row}>
          {p?.badges.map((b) => (
            <Badge key={b.badge} label={BADGE_LABEL[b.badge]} icon="check-decagram" tone="brand" />
          ))}
        </View>
      )}

      <ProfilePhotoCard profile={p} />

      {setupGap && (
        <Card onPress={() => router.push(gapRoute)} style={{ borderColor: colors.accent, borderWidth: 1 }}>
          <ListRow
            icon="calendar-alert"
            iconTone="accent"
            title={setupGap.title}
            subtitle={setupGap.detail}
            onPress={() => router.push(gapRoute)}
          />
        </Card>
      )}

      {/* settings */}
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <View style={{ paddingVertical: 12 }}>
          <ListRow
            title="Available for new bookings"
            subtitle={
              // The switch being ON does not mean the tutor is findable — an
              // unset timetable or no priced level hides them just as effectively.
              // Saying "you appear in search" while they don't is how this whole
              // confusion started, so the row reports the real state.
              !approved
                ? 'Goes live once you’re verified'
                : !p?.acceptingBookings
                  ? 'Paused — hidden from search'
                  : setupGap && blocksDiscovery(setupGap.primary)
                    ? 'Not in search yet — finish the setup above'
                    : setupGap
                      ? 'In search, but with no distance — add your area above'
                      : 'You appear in search and can be booked'
            }
            right={
              approved ? (
                <Toggle value={!!p?.acceptingBookings} onValueChange={(v) => availability.mutate(v)} />
              ) : (
                <Badge label="Pending" tone="neutral" />
              )
            }
          />
        </View>
        {approved && (
          <>
            <Divider />
            <View style={{ paddingVertical: 12 }}>
              <ListRow
                title="Weekly availability"
                subtitle={windowCount === 0 ? 'Not set — required to receive bookings' : `${windowCount} window${windowCount > 1 ? 's' : ''} set`}
                onPress={() => router.push('/availability')}
              />
            </View>
            <Divider />
            <View style={{ paddingVertical: 12 }}>
              <ListRow
                title="Levels & rates"
                subtitle={levelSummary}
                onPress={() => router.push('/levels')}
              />
            </View>
          </>
        )}
        <Divider />
        <View style={{ paddingVertical: 12 }}>
          {/* Both of these used to be dead ends: the onboarding wizard was the only
              caller of updateProfile and it stops accepting edits once a tutor is
              approved, so a tutor who moved house kept being matched to their old
              neighbourhood with nothing in the app to change it. */}
          <ListRow
            title="Service area"
            value={p?.serviceGeohash5 ? `~${p.serviceRadiusKm} km` : 'Not set'}
            onPress={() => router.push('/profile-details')}
          />
        </View>
        <Divider />
        <View style={{ paddingVertical: 12 }}>
          <ListRow
            title="Languages"
            value={(p?.languages ?? []).join(', ') || '—'}
            onPress={() => router.push('/profile-details')}
          />
        </View>
        <Divider />
        <View style={{ paddingVertical: 12 }}>
          <ListRow
            title="Your details"
            subtitle="Teaching mode, bio, experience and service area"
            onPress={() => router.push('/profile-details')}
          />
        </View>
        <Divider />
        <View style={{ paddingVertical: 12 }}>
          <ListRow
            title="Payout preferences"
            value={momo ? `···${momo.slice(-4)}` : 'Add MoMo'}
            onPress={() => router.push('/(tabs)/wallet')}
          />
        </View>
      </Card>

      <Card onPress={() => router.push('/progress')}>
        <ListRow icon="file-chart-outline" iconTone="brandSoft" title="Progress reports" subtitle="The monthly report each family reads" onPress={() => router.push('/progress')} />
      </Card>

      <Card onPress={() => router.push('/reviews')}>
        <ListRow icon="star-outline" iconTone="brandSoft" title="Reviews" subtitle="Ratings & feedback from parents" onPress={() => router.push('/reviews')} />
      </Card>

      <Card onPress={() => router.push('/disputes')}>
        <ListRow icon="scale-balance" iconTone="brandSoft" title="Disputes" subtitle="Report or track a session issue" onPress={() => router.push('/disputes')} />
      </Card>

      <SectionTitle>Child safety</SectionTitle>
      <Card>
        <Muted style={{ marginBottom: 12 }}>
          You signed a declaration to report any concern about a child&apos;s welfare. Reports go
          straight to our safeguarding team, the family is not told you reported, and your sessions
          carry on as normal.
        </Muted>
        <ReportWelfareConcernButton />
        <ListRow
          icon="clipboard-text-clock-outline"
          iconTone="brandSoft"
          title="Concerns you reported"
          subtitle="See that a concern arrived and was reviewed"
          onPress={() => router.push('/welfare-reports')}
        />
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
      <Text style={{ textAlign: 'center', color: colors.faint, fontFamily: fonts.body, fontSize: 12 }}>Sua · Teacher</Text>
    </Screen>
  );
}
