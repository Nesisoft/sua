import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Avatar,
  Badge,
  Button,
  Card,
  DayTile,
  GreenHeader,
  IconTile,
  ListRow,
  Muted,
  Screen,
  SectionTitle,
  colors,
  fonts,
  registerForPush,
  styles,
  useApi,
  useNotifications,
  useParentProfile,
  useSessions,
  useWards,
} from '@sua/mobile-core';

const STARTABLE = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

function familyTitle(fullName?: string | null) {
  if (!fullName) return 'Your family';
  const last = fullName.trim().split(/\s+/).pop();
  return last ? `The ${last} home` : 'Your family';
}

function timeTile(iso: string) {
  const d = new Date(iso);
  const h = d.getHours();
  return { top: String(((h + 11) % 12) + 1), bottom: h < 12 ? 'AM' : 'PM' };
}

export default function Home() {
  const api = useApi();
  const router = useRouter();
  const profile = useParentProfile();
  const wards = useWards();
  const sessions = useSessions();
  const notifications = useNotifications();
  const unread = (notifications.data ?? []).filter((n) => n.status !== 'read').length;

  useEffect(() => {
    void registerForPush(api);
  }, [api]);

  const next = (sessions.data ?? [])
    .filter((s) => STARTABLE.includes(s.status))
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart))[0];
  const wardCount = wards.data?.length ?? 0;

  return (
    <Screen
      header={
        <GreenHeader
          subtitle="Akwaaba 👋"
          title={familyTitle(profile.data?.fullName)}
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
      {next && (
        <>
          <SectionTitle>Upcoming session</SectionTitle>
          <Card onPress={() => router.push(`/session/${next.id}`)}>
            <View style={styles.row}>
              <DayTile {...timeTile(next.scheduledStart)} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.h3}>{next.mode === 'virtual' ? 'Virtual session' : 'In-person session'}</Text>
                <Muted>
                  {new Date(next.scheduledStart).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} ·{' '}
                  {new Date(next.scheduledStart).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                </Muted>
              </View>
              <Button title={next.status === 'teacher_arrived' ? 'Check in' : 'View'} primary compact full={false} onPress={() => router.push(`/session/${next.id}`)} />
            </View>
          </Card>
        </>
      )}

      <Card onPress={() => router.push('/(tabs)/find')}>
        <ListRow
          icon="card-search-outline"
          iconTone="brandSoft"
          title="Find a verified tutor"
          subtitle="Search by subject, level & distance"
          onPress={() => router.push('/(tabs)/find')}
        />
      </Card>

      <Card onPress={() => router.push('/wards')}>
        <ListRow
          icon="account-child-outline"
          iconTone="brandSoft"
          title="Your children"
          subtitle={wardCount > 0 ? `${wardCount} added · tap to manage or add another` : 'Add a child to start booking'}
          onPress={() => router.push('/wards')}
        />
      </Card>

      <Card onPress={() => router.push('/progress')}>
        <ListRow
          icon="file-chart-outline"
          iconTone="brandSoft"
          title="Progress reports"
          subtitle="Monthly summaries for each child"
          onPress={() => router.push('/progress')}
        />
      </Card>

      <Card onPress={() => router.push('/notifications')}>
        <ListRow
          icon="bell-outline"
          iconTone="brandSoft"
          title="Notifications"
          subtitle={unread > 0 ? `${unread} new` : 'Reminders & updates'}
          right={unread > 0 ? <Badge label={String(unread)} tone="brand" /> : undefined}
          onPress={() => router.push('/notifications')}
        />
      </Card>

      <SectionTitle>Why families trust Sua</SectionTitle>
      <Trust icon="shield-check" title="Three-gate vetting" body="ID, certificates & references checked before any teacher goes live." />
      <Trust icon="credit-card-lock" title="Escrow billing" body="Pay one month at a time — released to the teacher per verified session." />
      <Trust icon="map-marker-check" title="Mutual check-in" body="Both devices scan to confirm every session actually happened." />
    </Screen>
  );
}

function Trust({ icon, title, body }: { icon: React.ComponentProps<typeof IconTile>['icon']; title: string; body: string }) {
  return (
    <Card>
      <View style={styles.row}>
        <IconTile icon={icon} tone="brandSoft" />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.h3, { fontFamily: fonts.semibold }]}>{title}</Text>
          <Muted style={{ color: colors.inkSoft }}>{body}</Muted>
        </View>
      </View>
    </Card>
  );
}
