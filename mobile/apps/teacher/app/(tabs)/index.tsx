import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Avatar,
  Badge,
  Button,
  Card,
  DayTile,
  Divider,
  GreenHeader,
  IconTile,
  ListRow,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  colors,
  fonts,
  money,
  registerForPush,
  styles,
  useApi,
  useConversations,
  useNotifications,
  useProfile,
  useSessions,
  useStatus,
  useWallet,
} from '@sua/mobile-core';
import type { SessionDto } from '@sua/shared';

const STARTABLE = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

function isToday(iso: string) {
  const d = new Date(iso);
  const n = new Date();
  return d.toDateString() === n.toDateString();
}

function timeTile(iso: string) {
  const d = new Date(iso);
  const h = d.getHours();
  const hour12 = ((h + 11) % 12) + 1;
  return { top: String(hour12), bottom: h < 12 ? 'AM' : 'PM' };
}

export default function Home() {
  const api = useApi();
  const router = useRouter();
  const profile = useProfile();
  const status = useStatus();
  const sessions = useSessions();
  const wallet = useWallet();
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

      {/* wallet summary */}
      <Card>
        <View style={styles.rowBetween}>
          <View style={{ gap: 2 }}>
            <Muted>Available to withdraw</Muted>
            <Text style={{ fontFamily: fonts.display, fontSize: 30, color: colors.brand, letterSpacing: -0.6 }}>
              {wallet.data ? money(wallet.data.balanceMinor, wallet.data.currency) : '—'}
            </Text>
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

      {action && (
        <Card tone="accent" onPress={() => router.push('/notifications')}>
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

      {/* subjects & rates */}
      <Card onPress={() => router.push('/(tabs)/profile')}>
        <ListRow
          icon="book-open-variant"
          iconTone="brandSoft"
          title="Your subjects & rates"
          subtitle={subjectNames ? `${subjectNames} · tap to manage` : 'Add the subjects you teach'}
          onPress={() => router.push('/(tabs)/profile')}
        />
      </Card>

      {/* today's sessions */}
      <SectionTitle>{today.length > 0 ? "Today's sessions" : 'Next up'}</SectionTitle>
      {shown.length > 0 ? (
        shown.map((s) => <SessionRow key={s.id} s={s} onPress={() => router.push(`/session/${s.id}`)} />)
      ) : (
        <Card>
          <Muted>{sessions.isError ? 'Couldn’t load your sessions.' : 'No upcoming sessions yet.'}</Muted>
        </Card>
      )}

      {/* messages */}
      <Card onPress={() => router.push('/messages')}>
        <ListRow
          icon="message-text-outline"
          iconTone="brandSoft"
          title="Messages"
          subtitle={unread > 0 ? `${unread} unread` : 'Chat with parents'}
          right={unread > 0 ? <Badge label={String(unread)} tone="brand" /> : undefined}
          onPress={() => router.push('/messages')}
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

function SessionRow({ s, onPress }: { s: SessionDto; onPress: () => void }) {
  const t = timeTile(s.scheduledStart);
  const startable = STARTABLE.includes(s.status);
  return (
    <Card onPress={onPress}>
      <View style={styles.row}>
        <DayTile top={t.top} bottom={t.bottom} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.h3}>{s.mode === 'virtual' ? 'Virtual session' : 'In-person session'}</Text>
          <Muted>
            {s.durationMinutes ? `${Math.round(s.durationMinutes / 60)} hr · ` : ''}
            {new Date(s.scheduledStart).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
          </Muted>
        </View>
        {startable ? (
          <Button title={s.status === 'open' ? 'Open' : 'Start'} primary compact full={false} onPress={onPress} />
        ) : (
          <StatusBadge status={s.status} />
        )}
      </View>
    </Card>
  );
}
