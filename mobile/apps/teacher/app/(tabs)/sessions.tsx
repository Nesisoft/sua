import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import {
  Card,
  EmptyState,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  shortDateTime,
  styles,
  useSessions,
} from '@sua/mobile-core';
import type { SessionDto } from '@sua/shared';

const UPCOMING = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

export default function Sessions() {
  const router = useRouter();
  const { data, isLoading, isError } = useSessions();

  if (isLoading)
    return (
      <Screen>
        <Muted>Loading sessions…</Muted>
      </Screen>
    );
  if (isError)
    return (
      <Screen>
        <EmptyState text="Couldn’t load sessions." />
      </Screen>
    );
  if (!data || data.length === 0)
    return (
      <Screen>
        <EmptyState text="No sessions yet. They appear once a contract starts." />
      </Screen>
    );

  const upcoming = data
    .filter((s) => UPCOMING.includes(s.status))
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  const past = data
    .filter((s) => !UPCOMING.includes(s.status))
    .sort((a, b) => b.scheduledStart.localeCompare(a.scheduledStart));

  const row = (s: SessionDto) => (
    <Card key={s.id} onPress={() => router.push(`/session/${s.id}`)}>
      <View style={styles.rowBetween}>
        <Text style={styles.body}>{shortDateTime(s.scheduledStart)}</Text>
        <StatusBadge status={s.status} />
      </View>
      <Muted>{s.mode === 'virtual' ? 'Virtual session' : 'In-person session'}</Muted>
    </Card>
  );

  return (
    <Screen>
      {upcoming.length > 0 && <SectionTitle>Upcoming</SectionTitle>}
      {upcoming.map(row)}
      {past.length > 0 && <SectionTitle>Past</SectionTitle>}
      {past.map(row)}
    </Screen>
  );
}
