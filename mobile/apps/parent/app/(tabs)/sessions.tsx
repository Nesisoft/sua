import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Card,
  DayTile,
  EmptyState,
  H1,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  styles,
  useSessions,
} from '@sua/mobile-core';
import type { SessionDto } from '@sua/shared';

const UPCOMING = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

function dayTile(iso: string) {
  const d = new Date(iso);
  return { top: d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase().slice(0, 3), bottom: String(d.getDate()) };
}
function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export default function Sessions() {
  const router = useRouter();
  const { data, isLoading, isError } = useSessions();

  if (isLoading) return <Screen contentStyle={{ paddingTop: 24 }}><Loading text="Loading sessions…" /></Screen>;

  const all = data ?? [];
  const upcoming = all.filter((s) => UPCOMING.includes(s.status)).sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  const past = all.filter((s) => !UPCOMING.includes(s.status)).sort((a, b) => b.scheduledStart.localeCompare(a.scheduledStart));

  const row = (s: SessionDto) => {
    const t = dayTile(s.scheduledStart);
    return (
      <Card key={s.id} onPress={() => router.push(`/session/${s.id}`)}>
        <View style={styles.row}>
          <DayTile top={t.top} bottom={t.bottom} tone={UPCOMING.includes(s.status) ? 'brand' : 'sand'} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.h3}>{s.mode === 'virtual' ? 'Virtual session' : 'In-person session'}</Text>
            <Muted>{fmtTime(s.scheduledStart)}</Muted>
          </View>
          <StatusBadge status={s.status} />
        </View>
      </Card>
    );
  };

  return (
    <Screen contentStyle={{ paddingTop: 24 }}>
      <H1>Sessions</H1>
      {isError && <EmptyState text="Couldn’t load sessions." />}
      {all.length === 0 && !isError && (
        <EmptyState icon="calendar-blank-outline" text="No sessions yet. They appear once you’ve booked a tutor." />
      )}
      {upcoming.length > 0 && <SectionTitle>Upcoming</SectionTitle>}
      {upcoming.map(row)}
      {past.length > 0 && <SectionTitle>Past</SectionTitle>}
      {past.map(row)}
    </Screen>
  );
}
