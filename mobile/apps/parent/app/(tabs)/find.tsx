import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Button,
  Chip,
  H1,
  Label,
  Muted,
  Screen,
  Segmented,
  colors,
  fonts,
  styles,
  useParentProfile,
  useSubjects,
} from '@sua/mobile-core';
import type { TeachingCapability } from '@sua/shared';

type ModeFilter = 'in_person' | 'virtual' | 'any';

export default function Find() {
  const router = useRouter();
  const subjects = useSubjects();
  const profile = useParentProfile();

  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [mode, setMode] = useState<ModeFilter>('any');
  const [nearby, setNearby] = useState(true);

  const geohash = profile.data?.addressGeohash5 ?? undefined;

  function showTutors() {
    const params: Record<string, string> = {};
    if (subjectId) params.subjectId = subjectId;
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

  return (
    <Screen contentStyle={{ paddingTop: 24, gap: 18 }}>
      <View style={{ gap: 4 }}>
        <H1>Find a tutor</H1>
        <Muted>{geohash ? 'Filter by subject, mode & distance.' : 'Filter by subject and mode.'}</Muted>
      </View>

      <View style={{ gap: 8 }}>
        <Label>Subject</Label>
        <View style={styles.row}>
          {(subjects.data ?? []).map((s) => (
            <Chip key={s.id} label={s.name} active={subjectId === s.id} onPress={() => setSubjectId(subjectId === s.id ? null : s.id)} />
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

      <Button title="Show tutors" primary icon="magnify" onPress={showTutors} />
      {!geohash ? (
        <Muted style={{ textAlign: 'center', fontSize: 12.5, color: colors.faint, fontFamily: fonts.body }}>
          Set your area in your profile to sort tutors by distance.
        </Muted>
      ) : null}
    </Screen>
  );
}
