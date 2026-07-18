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

export default function Find() {
  const router = useRouter();
  const wards = useWards();
  const subjects = useSubjects();
  const profile = useParentProfile();

  const [wardId, setWardId] = useState<string | null>(null);
  const [mode, setMode] = useState<ModeFilter>('any');
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [nearby, setNearby] = useState(true);

  const geohash = profile.data?.addressGeohash5 ?? undefined;
  const ward = wards.data?.find((w) => w.id === wardId) ?? null;
  // Only the child's level's subjects — a subject belongs to exactly one level.
  const levelSubjects = ward?.levelId != null ? (subjects.data ?? []).filter((s) => s.levelId === ward.levelId) : [];

  function pickWard(id: string) {
    setWardId(id);
    setSubjectId(null); // subjects differ by level — reset on child change
  }

  function showTutors() {
    if (!wardId || !subjectId || ward?.levelId == null) return;
    const params: Record<string, string> = {
      wardId,
      subjectId,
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
      <ScreenTitle title="Find a tutor" subtitle="Pick your child, then their subject and mode." />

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
        <Label>{ward?.levelCode ? `Subject (${ward.levelCode})` : 'Subject'}</Label>
        {!ward ? (
          <Muted>Pick a child above to see the subjects for their class.</Muted>
        ) : ward.levelId == null ? (
          <AlertNote tone="warn" icon="alert-circle-outline">
            {ward.fullName} has no class set. Add their class on the Children screen to find matching tutors.
          </AlertNote>
        ) : levelSubjects.length === 0 ? (
          <Muted>No subjects are configured for this class yet.</Muted>
        ) : (
          <View style={styles.row}>
            {levelSubjects.map((s) => (
              <Chip key={s.id} label={s.name} active={subjectId === s.id} onPress={() => setSubjectId(subjectId === s.id ? null : s.id)} />
            ))}
          </View>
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

      <Button title="Show tutors" primary icon="magnify" disabled={!wardId || !subjectId} onPress={showTutors} />
      {!geohash ? (
        <Muted style={{ textAlign: 'center', fontSize: 12.5, color: colors.faint, fontFamily: fonts.body }}>
          Set your area in your profile to sort tutors by distance.
        </Muted>
      ) : null}
    </Screen>
  );
}
