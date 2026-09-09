import { useEffect, useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Avatar,
  Badge,
  Button,
  Card,
  GreenHeader,
  IconTile,
  Muted,
  Screen,
  SectionTitle,
  SessionCard,
  Skeleton,
  SkeletonCard,
  colors,
  loadState,
  registerForPush,
  styles,
  useApi,
  PaymentDueCard,
  useBookings,
  useNotifications,
  useParentProfile,
  useSessions,
  useWards,
} from '@sua/mobile-core';
import type { ComponentProps } from 'react';

const STARTABLE = ['scheduled', 'reminded', 'teacher_arrived', 'open'];
/** A booking the parent still needs to finish paying for. */
const RESUMABLE = ['draft', 'payment_pending'];

function familyTitle(fullName?: string | null) {
  if (!fullName) return 'Your family';
  const last = fullName.trim().split(/\s+/).pop();
  return last ? `The ${last} home` : 'Your family';
}

export default function Home() {
  const api = useApi();
  const router = useRouter();
  const profile = useParentProfile();
  const wards = useWards();
  const sessions = useSessions();
  const bookings = useBookings();
  const notifications = useNotifications();
  const unread = (notifications.data ?? []).filter((n) => n.status !== 'read').length;
  // Surface an unfinished booking so an abandoned checkout is never stranded.
  const resumable = (bookings.data ?? []).find((b) => RESUMABLE.includes(b.status));

  useEffect(() => {
    void registerForPush(api);
  }, [api]);

  // A cold start has no cached data (nothing persists the query cache), so
  // "0 children" and "we don't know yet" look identical — which is how a family
  // with two children and a booked session got shown "Add your first child"
  // every time they opened the app. Decide the block only once its inputs exist.
  const primary = loadState(wards, sessions);
  const wardCount = wards.data?.length ?? 0;
  const upcoming = (sessions.data ?? [])
    .filter((s) => STARTABLE.includes(s.status))
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  // With several children, surface each child's SOONEST upcoming session so no
  // child is hidden behind another's earlier session.
  const nextByChild = useMemo(() => {
    const seen = new Set<string>();
    const out: typeof upcoming = [];
    for (const s of upcoming) {
      if (s.wardId && !seen.has(s.wardId)) {
        seen.add(s.wardId);
        out.push(s);
      }
    }
    return out;
  }, [upcoming]);
  const multiChild = wardCount > 1;

  return (
    <Screen
      header={
        <GreenHeader
          subtitle="Akwaaba 👋"
          title={
            profile.isPending ? <Skeleton width="58%" height={30} radius={10} onDark /> : familyTitle(profile.data?.fullName)
          }
          right={
            <Pressable onPress={() => router.push('/(tabs)/profile')} accessibilityRole="button" accessibilityLabel="Open profile">
              <Avatar name={profile.data?.fullName} size={52} onDark />
            </Pressable>
          }
        >
          <Badge label="Family account" icon="account-group" onDark />
          <Badge label="Escrow protected" icon="shield-check" onDark />
        </GreenHeader>
      }
    >
      {/* Money first. Sua bills monthly in advance and nothing used to say so —
          funding sat behind Wallet → a booking → its detail. Renders nothing
          when every arrangement is paid up. */}
      <PaymentDueCard onOpenDetail={() => router.push('/(tabs)/wallet')} />

      {/* Resumable booking: an abandoned checkout left a booking to finish paying. */}
      {resumable && (
        <Card tone="accent" onPress={() => router.push(`/booking/detail/${resumable.id}`)}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[styles.h3, { color: colors.warn }]}>Finish your booking setup</Text>
              <Muted style={{ color: colors.inkSoft }}>You have a booking that still needs payment. Tap to finish.</Muted>
            </View>
            <IconTile icon="progress-clock" tone="accent" />
          </View>
        </Card>
      )}

      {/* Primary, state-driven block: onboard → upcoming session(s) → find a tutor.
          Never renders one of those states before its data has arrived — each is
          a claim about this family, and the wrong one is alarming. */}
      {primary === 'loading' ? (
        <SkeletonCard lines={2} />
      ) : primary === 'error' ? (
        <Card onPress={() => { void wards.refetch(); void sessions.refetch(); }}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.h3}>Couldn’t load your family</Text>
              <Muted>Check your connection, then tap to try again.</Muted>
            </View>
            <IconTile icon="refresh" tone="sand" />
          </View>
        </Card>
      ) : wardCount === 0 ? (
        <Card tone="accent" onPress={() => router.push('/wards')}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[styles.h2, { color: colors.warn }]}>Add your first child</Text>
              <Muted style={{ color: colors.inkSoft }}>Add a child, then book a verified tutor for them.</Muted>
            </View>
            <IconTile icon="account-child" tone="accent" />
          </View>
        </Card>
      ) : nextByChild.length > 0 ? (
        <>
          <SectionTitle>{multiChild ? 'Upcoming — one per child' : 'Upcoming session'}</SectionTitle>
          {nextByChild.map((s) => (
            <SessionCard
              key={s.id}
              session={s}
              showTutor
              showChild={multiChild}
              onPress={() => router.push(`/session/${s.id}`)}
              action={
                <Button
                  title={s.status === 'teacher_arrived' ? 'Check in' : 'View'}
                  primary
                  compact
                  full={false}
                  onPress={() => router.push(`/session/${s.id}`)}
                />
              }
            />
          ))}
        </>
      ) : (
        <Card tone="brand" onPress={() => router.push('/(tabs)/find')}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[styles.h2, { color: colors.brandDark }]}>Find a verified tutor</Text>
              <Muted style={{ color: colors.inkSoft }}>No sessions coming up — book a tutor for your family.</Muted>
            </View>
            <IconTile icon="card-search" tone="brand" />
          </View>
        </Card>
      )}

      {/* Quick actions */}
      <SectionTitle>Quick actions</SectionTitle>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <QuickTile icon="card-search" label="Find a tutor" onPress={() => router.push('/(tabs)/find')} />
        <QuickTile
          icon="account-child-outline"
          label="Children"
          sublabel={wards.isPending ? undefined : wardCount > 0 ? `${wardCount} added` : 'Add a child'}
          onPress={() => router.push('/wards')}
        />
      </View>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <QuickTile icon="file-chart-outline" label="Progress" sublabel="Monthly reports" onPress={() => router.push('/progress')} />
        <QuickTile icon="inbox" label="Inbox" sublabel="Messages & alerts" badge={unread} onPress={() => router.push('/(tabs)/inbox')} />
      </View>
    </Screen>
  );
}

function QuickTile({
  icon,
  label,
  sublabel,
  badge,
  onPress,
}: {
  icon: ComponentProps<typeof IconTile>['icon'];
  label: string;
  sublabel?: string;
  badge?: number;
  onPress: () => void;
}) {
  return (
    <Card onPress={onPress} style={{ flex: 1 }}>
      <View style={styles.rowBetween}>
        <IconTile icon={icon} tone="brandSoft" />
        {badge && badge > 0 ? <Badge label={String(badge)} tone="brand" /> : null}
      </View>
      <Text style={styles.h3}>{label}</Text>
      {sublabel ? <Muted style={{ fontSize: 12 }}>{sublabel}</Muted> : null}
    </Card>
  );
}
