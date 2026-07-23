import { useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import {
  ChildFilter,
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
  const [childId, setChildId] = useState<string | null>(null);

  const all = data ?? [];

  // Distinct children that actually have sessions — drives the per-child filter.
  const children = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of all) if (s.wardId && s.wardName && !seen.has(s.wardId)) seen.set(s.wardId, s.wardName);
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  }, [all]);

  const filtered = childId ? all.filter((s) => s.wardId === childId) : all;
  const upcoming = filtered.filter((s) => UPCOMING.includes(s.status)).sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  const past = filtered.filter((s) => !UPCOMING.includes(s.status)).sort((a, b) => b.scheduledStart.localeCompare(a.scheduledStart));

  // Show the child pill only when there's more than one child to tell apart.
  const showChild = children.length > 1;
  const card = (s: SessionDto) => (
    <SessionCard key={s.id} session={s} showTutor showChild={showChild} onPress={() => router.push(`/session/${s.id}`)} />
  );

  return (
    <Screen>
      <ScreenTitle title="Sessions" />
      {isLoading && <Loading text="Loading sessions…" />}
      {isError && <EmptyState text="Couldn’t load sessions." />}
      {children.length > 1 && <ChildFilter options={children} value={childId} onChange={setChildId} />}
      {!isLoading && all.length === 0 && !isError && (
        <EmptyState icon="calendar-blank-outline" text="No sessions yet. They appear once you’ve booked a tutor." />
      )}
      {!isLoading && all.length > 0 && filtered.length === 0 && (
        <EmptyState icon="calendar-blank-outline" text="No sessions for this child yet." />
      )}
      {upcoming.length > 0 && <SectionTitle>Upcoming</SectionTitle>}
      {upcoming.map(card)}
      {past.length > 0 && <SectionTitle>Past</SectionTitle>}
      {past.map(card)}
    </Screen>
  );
}
