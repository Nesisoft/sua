import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import {
  Button,
  Card,
  DayTile,
  EmptyState,
  H1,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  StatusBadge,
  colors,
  fonts,
  styles,
  useSessions,
} from '@sua/mobile-core';
import type { SessionDto } from '@sua/shared';

const UPCOMING = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
function dayTile(iso: string) {
  const d = new Date(iso);
  return {
    top: d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase().slice(0, 3),
    bottom: String(d.getDate()),
  };
}

export default function Sessions() {
  const router = useRouter();
  const { data, isLoading, isError } = useSessions();

  if (isLoading) return <Screen contentStyle={{ paddingTop: 24 }}><Loading text="Loading sessions…" /></Screen>;
  if (isError)
    return (
      <Screen contentStyle={{ paddingTop: 24 }}>
        <H1>Sessions</H1>
        <EmptyState text="Couldn’t load sessions." />
      </Screen>
    );

  const all = data ?? [];
  const upcoming = all.filter((s) => UPCOMING.includes(s.status)).sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  const past = all.filter((s) => !UPCOMING.includes(s.status)).sort((a, b) => b.scheduledStart.localeCompare(a.scheduledStart));

  // The most-actionable session gets the prominent green card.
  const live = upcoming.find((s) => s.status === 'open' || s.status === 'teacher_arrived') ?? upcoming[0];
  const rest = upcoming.filter((s) => s.id !== live?.id);

  return (
    <Screen contentStyle={{ paddingTop: 24 }}>
      <H1>Sessions</H1>

      {live && (
        <View style={[styles.card, { backgroundColor: colors.brand, borderColor: colors.brand, gap: 12 }]}>
          <Text style={{ fontFamily: fonts.semibold, color: 'rgba(255,255,255,0.82)', fontSize: 13 }}>
            {live.status === 'open' ? 'In progress' : 'Next'} · {fmtTime(live.scheduledStart)}
          </Text>
          <Text style={{ fontFamily: fonts.displaySemi, color: colors.brandInk, fontSize: 20 }}>
            {live.mode === 'virtual' ? 'Virtual session' : 'In-person session'}
          </Text>
          <Text style={{ fontFamily: fonts.body, color: 'rgba(255,255,255,0.85)', fontSize: 13 }}>
            {live.durationMinutes ? `${Math.round(live.durationMinutes / 60)} hrs` : 'Tap to open'}
          </Text>
          <Button
            title={live.status === 'open' ? 'Open session' : "I've arrived — check in"}
            accent
            onPress={() => router.push(`/session/${live.id}`)}
          />
        </View>
      )}

      {rest.length > 0 && <SectionTitle>Upcoming</SectionTitle>}
      {rest.map((s) => (
        <SessionCard key={s.id} s={s} onPress={() => router.push(`/session/${s.id}`)} />
      ))}

      {past.length > 0 && <SectionTitle>Past</SectionTitle>}
      {past.map((s) => (
        <SessionCard key={s.id} s={s} onPress={() => router.push(`/session/${s.id}`)} />
      ))}

      {all.length === 0 && <EmptyState icon="calendar-blank-outline" text="No sessions yet. They appear once a contract starts." />}
    </Screen>
  );
}

function SessionCard({ s, onPress }: { s: SessionDto; onPress: () => void }) {
  const t = dayTile(s.scheduledStart);
  return (
    <Card onPress={onPress}>
      <View style={styles.row}>
        <DayTile top={t.top} bottom={t.bottom} tone="sand" />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.h3}>{s.mode === 'virtual' ? 'Virtual session' : 'In-person session'}</Text>
          <Muted>{fmtTime(s.scheduledStart)}</Muted>
        </View>
        <StatusBadge status={s.status} />
      </View>
    </Card>
  );
}
