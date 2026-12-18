import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Divider,
  GreenHeader,
  IconTile,
  ListRow,
  Muted,
  Screen,
  SectionTitle,
  SessionCard,
  Skeleton,
  SkeletonCard,
  UnpaidWorkCard,
  colors,
  dayLabel,
  discoveryBlockers,
  fonts,
  money,
  registerForPush,
  styles,
  useApi,
  useEarnings,
  useNotifications,
  useProfile,
  useSessions,
  useStatus,
  useWallet,
  visibilityHint,
} from '@sua/mobile-core';
import { FIX_ROUTE } from '../../src/visibility-routes';

const STARTABLE = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

function isToday(iso: string) {
  const d = new Date(iso);
  const n = new Date();
  return d.toDateString() === n.toDateString();
}

export default function Home() {
  const api = useApi();
  const router = useRouter();
  const profile = useProfile();
  const status = useStatus();
  const sessions = useSessions();
  const wallet = useWallet();
  const earnings = useEarnings();
  const notifications = useNotifications();

  useEffect(() => {
    void registerForPush(api);
  }, [api]);

  // Same rule as the parent home: a cold start has no cached data, so
  // `undefined === 'approved'` is false and an APPROVED tutor was told
  // "Verification in progress / Finish your verification" on every launch until
  // the first fetch landed. Not-yet-known is a third state, not "not approved".
  const verificationStatus = status.data?.verificationStatus ?? profile.data?.verificationStatus;
  const verificationKnown = verificationStatus !== undefined;
  const approved = verificationStatus === 'approved';
  const name = profile.data?.fullName ?? 'there';
  const rating = profile.data?.ratingAvg ?? 0;

  const upcoming = (sessions.data ?? [])
    .filter((s) => STARTABLE.includes(s.status))
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  const today = upcoming.filter((s) => isToday(s.scheduledStart));
  const shown = today.length > 0 ? today : upcoming.slice(0, 2);

  const action = (notifications.data ?? []).find(
    (n) => n.status !== 'read' && (n.template === 'amendment_proposed' || n.template === 'dispute_opened'),
  );

  // Per-session model: the tutor is priced per LEVEL (subjects are strengths).
  const levelSummary = (profile.data?.levels ?? [])
    .map((l) => `${l.levelCode} ${money(l.hourlyRateMinor, l.currency)}`)
    .join(' · ');
  // Un-settled pipeline (delivered-but-unreleased + upcoming) — a teaser under the balance.
  const coming = (earnings.data?.inFlightMinor ?? 0) + (earnings.data?.upcomingMinor ?? 0);

  // Why parents can't find them. An approved tutor with no timetable (or no
  // priced level) is silently absent from search — there is no error anywhere to
  // tell them, so it has to be said here, on the screen they actually open.
  // 'not_approved' is excluded: card 1 below already covers that case.
  const blockers = discoveryBlockers(profile.data).filter((b) => b !== 'not_approved');
  const renewal = profile.data?.childSafetyRenewal ?? null;
  const visibility = approved ? visibilityHint(blockers) : null;

  // Under the tutor setting the tutor supplies the room's URL. Until they do, a
  // virtual lesson has nowhere to happen and the family just sees "your tutor has
  // not shared one yet". `externalLink` is inherited per contract, so this only
  // fires for a room that genuinely does not exist yet. A room Sua provides is
  // never the tutor's job (`meetingRoomBy: 'sua'`).
  const needsMeetingLink = upcoming.find(
    (s) => s.mode === 'virtual' && !s.externalLink && s.meetingRoomBy !== 'sua',
  );

  return (
    <Screen
      header={
        <GreenHeader
          subtitle="Welcome back"
          title={profile.isPending ? <Skeleton width="52%" height={30} radius={10} onDark /> : name}
          right={<Avatar name={profile.data?.fullName} uri={profile.data?.photoUrl} size={52} onDark />}
        >
          {!verificationKnown ? (
            <Skeleton width={132} height={26} radius={13} onDark />
          ) : approved ? (
            <>
              <Badge label="Verified" icon="check-decagram" onDark />
              {rating > 0 ? <Badge label={rating.toFixed(1)} icon="star" onDark /> : null}
            </>
          ) : (
            <Badge label="Verification in progress" icon="progress-clock" onDark />
          )}
        </GreenHeader>
      }
    >
      {/* 1. Get-live nudge (unverified). Gated on KNOWING they're unverified. */}
      {verificationKnown && !approved && (
        <Card tone="accent" onPress={() => router.push('/(onboarding)')}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.h3, { color: colors.warn }]}>Finish your verification</Text>
              <Muted style={{ color: colors.inkSoft }}>Complete the steps to go live and start earning.</Muted>
            </View>
            <IconTile icon="arrow-right" tone="accent" />
          </View>
        </Card>
      )}

      {/* 2. Anything needing a response, up top */}
      {action && (
        <Card tone="accent" onPress={() => router.push('/(tabs)/inbox?tab=alerts')}>
          <View style={styles.row}>
            <IconTile icon={action.template === 'dispute_opened' ? 'alert' : 'swap-horizontal'} tone="accent" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.h3, { color: colors.warn }]}>
                {action.template === 'dispute_opened' ? 'A dispute needs your attention' : 'Change request from a parent'}
              </Text>
              <Muted style={{ color: colors.inkSoft }}>Tap to review and respond.</Muted>
            </View>
            <Text style={{ color: colors.warn, fontSize: 20 }}>›</Text>
          </View>
        </Card>
      )}

      {/* 3. An imminent online lesson with nowhere to happen. */}
      {needsMeetingLink && (
        <Card tone="accent" onPress={() => router.push(`/session/${needsMeetingLink.id}`)}>
          <View style={styles.row}>
            <IconTile icon="video-off-outline" tone="accent" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.h3, { color: colors.warn }]}>Add your meeting link</Text>
              <Muted style={{ color: colors.inkSoft }}>
                Your next online lesson has no link yet — the family can’t join without one.
              </Muted>
            </View>
            <Text style={{ color: colors.warn, fontSize: 20 }}>›</Text>
          </View>
        </Card>
      )}

      {/* 4. Work already taught that nobody has paid for. Above the day's
             sessions because it is the tutor's own money, and because the first
             they used to hear of it was their lessons being cancelled. Renders
             nothing when every family is paid up. */}
      <UnpaidWorkCard onMessage={(contractId) => router.push(`/chat/${contractId}`)} />

      {/* 4b. A revised Child Safety policy to re-sign, while the grace still runs.
              Once it has run out, card 5 says so instead (the tutor is hidden). */}
      {renewal && !renewal.hidden && (
        <Card tone="accent" onPress={() => router.push('/child-safety')}>
          <View style={styles.row}>
            <IconTile icon="shield-account-outline" tone="accent" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.h3, { color: colors.warn }]}>Please re-sign the Child Safety policy</Text>
              <Muted style={{ color: colors.inkSoft }}>
                Sua has updated it. Sign by {dayLabel(renewal.deadline)} to keep appearing to new families.
              </Muted>
            </View>
            <Text style={{ color: colors.warn, fontSize: 20 }}>›</Text>
          </View>
        </Card>
      )}

      {/* 5. Invisible to parents — nothing else on this screen will ever fill up
             until this is fixed, so it sits above the day's work. */}
      {visibility && (
        <Card
          tone={visibility.deliberate ? 'plain' : 'accent'}
          onPress={() => router.push(FIX_ROUTE[visibility.primary])}
          style={visibility.deliberate ? { borderColor: colors.border, borderWidth: 1 } : undefined}
        >
          <View style={styles.row}>
            <IconTile
              icon={visibility.deliberate ? 'pause-circle-outline' : 'calendar-alert'}
              tone={visibility.deliberate ? 'sand' : 'accent'}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.h3, { color: visibility.deliberate ? colors.ink : colors.warn }]}>
                {visibility.title}
              </Text>
              <Muted style={{ color: colors.inkSoft }}>{visibility.detail}</Muted>
            </View>
            <Text style={{ color: visibility.deliberate ? colors.muted : colors.warn, fontSize: 20 }}>›</Text>
          </View>
        </Card>
      )}

      {/* 6. The daily job: what's happening today */}
      <SectionTitle>{today.length > 0 ? "Today's sessions" : 'Next up'}</SectionTitle>
      {sessions.isPending ? (
        <SkeletonCard lines={2} />
      ) : shown.length > 0 ? (
        shown.map((s) => (
          <SessionCard
            key={s.id}
            session={s}
            onPress={() => router.push(`/session/${s.id}`)}
            action={
              STARTABLE.includes(s.status) ? (
                <Button
                  title={s.status === 'open' ? 'Open' : 'Start'}
                  primary
                  compact
                  full={false}
                  onPress={() => router.push(`/session/${s.id}`)}
                />
              ) : undefined
            }
          />
        ))
      ) : (
        <Card>
          <Muted>{sessions.isError ? 'Couldn’t load your sessions.' : 'No upcoming sessions yet.'}</Muted>
        </Card>
      )}

      {/* 6. Earnings */}
      <Card>
        <View style={styles.rowBetween}>
          <View style={{ gap: 2 }}>
            <Muted>Available to withdraw</Muted>
            <Text style={{ fontFamily: fonts.display, fontSize: 30, color: colors.brand, letterSpacing: -0.6 }}>
              {wallet.data ? money(wallet.data.balanceMinor, wallet.data.currency) : '—'}
            </Text>
            {coming > 0 && (
              <Muted style={{ fontSize: 12 }}>+ {money(coming, earnings.data?.currency)} coming in</Muted>
            )}
          </View>
          <Button title="Withdraw" primary compact full={false} onPress={() => router.push('/(tabs)/wallet')} />
        </View>
        <Divider />
        <View style={styles.rowBetween}>
          <Stat label="Sessions" value={profile.isPending ? '—' : String(profile.data?.completedSessions ?? 0)} />
          <Stat label="Rating" value={rating > 0 ? rating.toFixed(1) : '—'} />
          <Stat label="Levels" value={profile.isPending ? '—' : String(profile.data?.levels?.length ?? 0)} />
        </View>
      </Card>

      {/* 7. Management, down bottom */}
      <Card onPress={() => router.push('/(tabs)/profile')}>
        <ListRow
          icon="cash-multiple"
          iconTone="brandSoft"
          title="Levels & rates"
          subtitle={
            levelSummary
              ? `${levelSummary} · tap to manage`
              : profile.isPending
                ? 'Tap to manage'
                : 'Set your per-session rates'
          }
          onPress={() => router.push('/(tabs)/profile')}
        />
      </Card>
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 1 }}>
      <Muted style={{ fontSize: 12 }}>{label}</Muted>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 16, color: colors.ink }}>{value}</Text>
    </View>
  );
}

