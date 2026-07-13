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
  colors,
  fonts,
  money,
  registerForPush,
  styles,
  useApi,
  useConversations,
  useEarnings,
  useNotifications,
  useProfile,
  useSessions,
  useStatus,
  useWallet,
} from '@sua/mobile-core';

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
  const conversations = useConversations();
  const notifications = useNotifications();

  useEffect(() => {
    void registerForPush(api);
  }, [api]);

  const approved = (status.data?.verificationStatus ?? profile.data?.verificationStatus) === 'approved';
  const name = profile.data?.fullName ?? 'there';
  const rating = profile.data?.ratingAvg ?? 0;

  const upcoming = (sessions.data ?? [])
    .filter((s) => STARTABLE.includes(s.status))
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  const today = upcoming.filter((s) => isToday(s.scheduledStart));
  const shown = today.length > 0 ? today : upcoming.slice(0, 2);

  const unread = (conversations.data ?? []).reduce((n, c) => n + c.unreadCount, 0);
  const action = (notifications.data ?? []).find(
    (n) => n.status !== 'read' && (n.template === 'amendment_proposed' || n.template === 'dispute_opened'),
  );

  const subjectNames = (profile.data?.subjects ?? []).map((s) => s.subjectName).join(', ');
  // Un-settled pipeline (delivered-but-unreleased + upcoming) — a teaser under the balance.
  const coming = (earnings.data?.inFlightMinor ?? 0) + (earnings.data?.upcomingMinor ?? 0);

  return (
    <Screen
      header={
        <GreenHeader
          subtitle="Welcome back"
          title={name}
          right={<Avatar name={profile.data?.fullName} size={52} onDark />}
        >
          {approved ? (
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
      {/* 1. Get-live nudge (unverified) */}
      {!approved && (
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

      {/* 3. The daily job: what's happening today */}
      <SectionTitle>{today.length > 0 ? "Today's sessions" : 'Next up'}</SectionTitle>
      {shown.length > 0 ? (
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

      {/* 4. Earnings */}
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
          <Stat label="Sessions" value={String(profile.data?.completedSessions ?? 0)} />
          <Stat label="Rating" value={rating > 0 ? rating.toFixed(1) : '—'} />
          <Stat label="Subjects" value={String(profile.data?.subjects?.length ?? 0)} />
        </View>
      </Card>

      {/* 5. Management, down bottom */}
      <Card onPress={() => router.push('/(tabs)/profile')}>
        <ListRow
          icon="book-open-variant"
          iconTone="brandSoft"
          title="Your subjects & rates"
          subtitle={subjectNames ? `${subjectNames} · tap to manage` : 'Add the subjects you teach'}
          onPress={() => router.push('/(tabs)/profile')}
        />
      </Card>

      <Card onPress={() => router.push('/(tabs)/inbox')}>
        <ListRow
          icon="inbox"
          iconTone="brandSoft"
          title="Inbox"
          subtitle={unread > 0 ? `${unread} unread` : 'Messages & alerts'}
          right={unread > 0 ? <Badge label={String(unread)} tone="brand" /> : undefined}
          onPress={() => router.push('/(tabs)/inbox')}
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

