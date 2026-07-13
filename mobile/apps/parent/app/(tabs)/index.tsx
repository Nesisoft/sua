import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Avatar,
  Badge,
  Button,
  Card,
  GreenHeader,
  IconTile,
  ListRow,
  Muted,
  Screen,
  SectionTitle,
  SessionCard,
  colors,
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
          <SessionCard
            session={next}
            showTutor
            onPress={() => router.push(`/session/${next.id}`)}
            action={
              <Button
                title={next.status === 'teacher_arrived' ? 'Check in' : 'View'}
                primary
                compact
                full={false}
                onPress={() => router.push(`/session/${next.id}`)}
              />
            }
          />
        </>
      )}

      {/* Primary action — Find is no longer a tab, so it leads here as a hero. */}
      <Card tone="brand" onPress={() => router.push('/(tabs)/find')}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={[styles.h2, { color: colors.brandDark }]}>
              {wardCount > 0 ? 'Find another tutor' : 'Find a verified tutor'}
            </Text>
            <Muted style={{ color: colors.inkSoft }}>Search by subject, level & distance — every teacher identity-checked.</Muted>
          </View>
          <IconTile icon="card-search" tone="brand" />
        </View>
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
    </Screen>
  );
}
