import { useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import {
  Button,
  ChildFilter,
  EmptyState,
  Icon,
  Loading,
  Screen,
  ScreenTitle,
  SectionTitle,
  SessionCard,
  colors,
  fonts,
  modeMeta,
  styles,
  useSessions,
} from '@sua/mobile-core';

const UPCOMING = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

function fmtWhen(iso: string) {
  const d = new Date(iso);
  const day = d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${day} · ${time}`;
}

export default function Sessions() {
  const router = useRouter();
  const { data, isLoading, isError } = useSessions();
  const [studentId, setStudentId] = useState<string | null>(null);

  const all = data ?? [];

  // Distinct students (across contracts) that have sessions — drives the filter.
  const students = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of all) if (s.wardId && s.wardName && !seen.has(s.wardId)) seen.set(s.wardId, s.wardName);
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  }, [all]);

  const filtered = studentId ? all.filter((s) => s.wardId === studentId) : all;
  const upcoming = filtered.filter((s) => UPCOMING.includes(s.status)).sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  const past = filtered.filter((s) => !UPCOMING.includes(s.status)).sort((a, b) => b.scheduledStart.localeCompare(a.scheduledStart));

  // The most-actionable session gets the prominent green card.
  const live = upcoming.find((s) => s.status === 'open' || s.status === 'teacher_arrived') ?? upcoming[0];
  const rest = upcoming.filter((s) => s.id !== live?.id);
  const m = live ? modeMeta(live.mode) : null;

  return (
    <Screen>
      <ScreenTitle title="Sessions" />
      {isLoading && <Loading text="Loading sessions…" />}
      {isError && <EmptyState text="Couldn’t load sessions." />}
      {students.length > 1 && <ChildFilter options={students} value={studentId} onChange={setStudentId} />}

      {live && m && (
        <View style={[styles.card, { backgroundColor: colors.brand, borderColor: colors.brand, gap: 10 }]}>
          <Text style={{ fontFamily: fonts.semibold, color: 'rgba(255,255,255,0.82)', fontSize: 13 }}>
            {live.status === 'open' ? 'In progress' : 'Next up'} · {fmtWhen(live.scheduledStart)}
          </Text>
          <Text style={{ fontFamily: fonts.displaySemi, color: colors.brandInk, fontSize: 22, letterSpacing: -0.4 }}>
            {live.levelCode ? `${live.levelCode} session` : live.subjectName || `${m.label} session`}
          </Text>
          {(live.subjectNames?.length ? live.subjectNames.join(', ') : live.subjectName) ? (
            <Text style={{ fontFamily: fonts.body, color: 'rgba(255,255,255,0.9)', fontSize: 13 }}>
              Covers: {live.subjectNames?.length ? live.subjectNames.join(', ') : live.subjectName}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name={m.icon} size={15} color="rgba(255,255,255,0.85)" />
            <Text style={{ fontFamily: fonts.body, color: 'rgba(255,255,255,0.85)', fontSize: 13 }}>
              {m.label}
              {live.wardName ? ` · ${live.wardName}` : ''}
            </Text>
          </View>
          <Button
            title={live.status === 'open' ? 'Open session' : "I've arrived — check in"}
            accent
            onPress={() => router.push(`/session/${live.id}`)}
          />
        </View>
      )}

      {rest.length > 0 && <SectionTitle>Upcoming</SectionTitle>}
      {rest.map((s) => (
        <SessionCard key={s.id} session={s} onPress={() => router.push(`/session/${s.id}`)} />
      ))}

      {past.length > 0 && <SectionTitle>Past</SectionTitle>}
      {past.map((s) => (
        <SessionCard key={s.id} session={s} onPress={() => router.push(`/session/${s.id}`)} />
      ))}

      {!isLoading && all.length === 0 && (
        <EmptyState icon="calendar-blank-outline" text="No sessions yet. They appear once a contract starts." />
      )}
    </Screen>
  );
}
