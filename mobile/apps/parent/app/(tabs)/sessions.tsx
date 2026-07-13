import { useRouter } from 'expo-router';
import {
  EmptyState,
  Loading,
  Screen,
  ScreenTitle,
  SectionTitle,
  SessionCard,
  useSessions,
} from '@sua/mobile-core';
import type { SessionDto } from '@sua/shared';

const UPCOMING = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

export default function Sessions() {
  const router = useRouter();
  const { data, isLoading, isError } = useSessions();

  const all = data ?? [];
  const upcoming = all.filter((s) => UPCOMING.includes(s.status)).sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  const past = all.filter((s) => !UPCOMING.includes(s.status)).sort((a, b) => b.scheduledStart.localeCompare(a.scheduledStart));

  const card = (s: SessionDto) => (
    <SessionCard key={s.id} session={s} showTutor onPress={() => router.push(`/session/${s.id}`)} />
  );

  return (
    <Screen>
      <ScreenTitle title="Sessions" />
      {isLoading && <Loading text="Loading sessions…" />}
      {isError && <EmptyState text="Couldn’t load sessions." />}
      {!isLoading && all.length === 0 && !isError && (
        <EmptyState icon="calendar-blank-outline" text="No sessions yet. They appear once you’ve booked a tutor." />
      )}
      {upcoming.length > 0 && <SectionTitle>Upcoming</SectionTitle>}
      {upcoming.map(card)}
      {past.length > 0 && <SectionTitle>Past</SectionTitle>}
      {past.map(card)}
    </Screen>
  );
}
