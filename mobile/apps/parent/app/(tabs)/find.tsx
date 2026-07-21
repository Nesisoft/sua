import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  AlertNote,
  Button,
  Chip,
  EmptyState,
  Label,
  Muted,
  Screen,
  ScreenTitle,
  Segmented,
  colors,
  fonts,
  styles,
  useParentProfile,
  useSubjects,
  useWards,
} from '@sua/mobile-core';
import type { TeachingCapability } from '@sua/shared';

type ModeFilter = 'in_person' | 'virtual' | 'any';

/** A parent can search for up to this many subjects at once (discovery filter). */
const MAX_SUBJECTS = 3;

export default function Find() {
  const router = useRouter();
  const wards = useWards();
  const subjects = useSubjects();
  const profile = useParentProfile();

  const [wardId, setWardId] = useState<string | null>(null);
  const [mode, setMode] = useState<ModeFilter>('any');
  const [subjectIds, setSubjectIds] = useState<string[]>([]);
  const [nearby, setNearby] = useState(true);

  const geohash = profile.data?.addressGeohash5 ?? undefined;
  const ward = wards.data?.find((w) => w.id === wardId) ?? null;
  // Only the child's level's subjects — a subject belongs to exactly one level.
  const levelSubjects = ward?.levelId != null ? (subjects.data ?? []).filter((s) => s.levelId === ward.levelId) : [];

  function pickWard(id: string) {
    setWardId(id);
    setSubjectIds([]); // subjects differ by level — reset on child change
  }

  // Multi-select up to MAX_SUBJECTS; tapping an active chip removes it.
  function toggleSubject(id: string) {
    setSubjectIds((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (cur.length >= MAX_SUBJECTS) return cur; // cap reached — ignore
      return [...cur, id];
    });
  }

  const atCap = subjectIds.length >= MAX_SUBJECTS;

  function showTutors() {
    if (!wardId || subjectIds.length === 0 || ward?.levelId == null) return;
    const params: Record<string, string> = {
      wardId,
      subjectIds: subjectIds.join(','),
      levelId: String(ward.levelId),
    };
    if (mode !== 'any') params.capability = mode as TeachingCapability;
    if (nearby && geohash) {
      params.near = geohash;
      params.radiusKm = '5';
      params.sort = 'distance';
    } else {
      params.sort = 'rating';
    }
    router.push({ pathname: '/results', params });
  }

  if (wards.data && wards.data.length === 0) {
    return (
      <Screen contentStyle={{ gap: 18 }}>
        <ScreenTitle title="Find a tutor" subtitle="Add a child first — tutors are matched to their class." />
        <EmptyState icon="account-child-outline" text="Add a child to see the tutors and subjects for their level." />
        <Button title="Add a child" primary icon="plus" onPress={() => router.push('/wards')} />
      </Screen>
    );
  }

  return (
    <Screen contentStyle={{ gap: 18 }}>
      <ScreenTitle title="Find a tutor" subtitle="Pick your child, their subjects (up to 3), and mode." />

      <View style={{ gap: 8 }}>
        <Label>For which child?</Label>
        <View style={styles.row}>
          {(wards.data ?? []).map((w) => (
            <Chip key={w.id} label={w.classLabel ? `${w.fullName} · ${w.classLabel}` : w.fullName} active={wardId === w.id} onPress={() => pickWard(w.id)} />
          ))}
        </View>
      </View>

      <View style={{ gap: 8 }}>
        <Label>Mode</Label>
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'in_person', label: 'In-person' },
            { value: 'virtual', label: 'Virtual' },
            { value: 'any', label: 'Either' },
          ]}
        />
      </View>

      <View style={{ gap: 8 }}>
        <View style={styles.rowBetween}>
          <Label>{ward?.levelCode ? `Subjects (${ward.levelCode})` : 'Subjects'}</Label>
          {ward?.levelId != null && levelSubjects.length > 0 ? (
            <Muted style={{ fontSize: 12.5 }}>{subjectIds.length} of {MAX_SUBJECTS} chosen</Muted>
          ) : null}
        </View>
        {!ward ? (
          <Muted>Pick a child above to see the subjects for their class.</Muted>
        ) : ward.levelId == null ? (
          <AlertNote tone="warn" icon="alert-circle-outline">
            {ward.fullName} has no class set. Add their class on the Children screen to find matching tutors.
          </AlertNote>
        ) : levelSubjects.length === 0 ? (
          <Muted>No subjects are configured for this class yet.</Muted>
        ) : (
          <>
            <View style={styles.row}>
              {levelSubjects.map((s) => {
                const active = subjectIds.includes(s.id);
                return (
                  <Chip key={s.id} label={s.name} active={active} disabled={!active && atCap} onPress={() => toggleSubject(s.id)} />
                );
              })}
            </View>
            <Muted style={{ fontSize: 12.5 }}>
              {atCap
                ? `Up to ${MAX_SUBJECTS} subjects per session — tap one to swap.`
                : 'Pick the subjects this session should cover (up to 3). One session, one fee.'}
            </Muted>
          </>
        )}
      </View>

      {geohash && (
        <View style={{ gap: 8 }}>
          <Label>Distance</Label>
          <Segmented
            value={nearby ? 'near' : 'any'}
            onChange={(v) => setNearby(v === 'near')}
            options={[
              { value: 'near', label: 'Within 5 km' },
              { value: 'any', label: 'Anywhere' },
            ]}
          />
        </View>
      )}

      <Button title="Show tutors" primary icon="magnify" disabled={!wardId || subjectIds.length === 0} onPress={showTutors} />
      {!geohash ? (
        <Muted style={{ textAlign: 'center', fontSize: 12.5, color: colors.faint, fontFamily: fonts.body }}>
          Set your area in your profile to sort tutors by distance.
        </Muted>
      ) : null}
    </Screen>
  );
}
