import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Avatar,
  Badge,
  Card,
  EmptyState,
  GreenHeader,
  Loading,
  Muted,
  Screen,
  Stars,
  colors,
  fonts,
  money,
  styles,
  useTeacherSearch,
} from '@sua/mobile-core';
import type { BadgeType, PublicTeacherDto, TeacherSearchQuery } from '@sua/shared';

const BADGE_LABEL: Record<BadgeType, string> = {
  verified: 'Verified',
  ges_licensed: 'GES Licensed',
  school_verified: 'School-Verified',
  community_referred: 'Community-Referred',
};

/** The tutor's per-session rate for the searched level (per-session model). */
function levelRate(t: PublicTeacherDto, levelId?: number): number | null {
  const rows = t.levels.filter((l) => levelId == null || l.levelId === levelId).map((l) => l.hourlyRateMinor);
  return rows.length ? Math.min(...rows) : null;
}
function strengths(t: PublicTeacherDto) {
  return [...new Set(t.subjects.map((s) => s.subjectName))].slice(0, 4).join(' · ');
}

export default function Results() {
  const params = useLocalSearchParams<{
    wardId?: string;
    subjectIds?: string;
    levelId?: string;
    capability?: string;
    near?: string;
    radiusKm?: string;
    sort?: string;
  }>();

  // Per-session model: discovery matches on the child's LEVEL. The parent's chosen
  // subjects are the session's content (carried into booking), NOT a tutor filter.
  const levelId = params.levelId ? Number(params.levelId) : undefined;
  const chosenSubjectIds = (params.subjectIds ?? '').split(',').filter(Boolean);
  const query: TeacherSearchQuery = {
    levelId,
    capability: params.capability as TeacherSearchQuery['capability'],
    near: params.near,
    radiusKm: params.radiusKm ? Number(params.radiusKm) : undefined,
    sort: params.sort as TeacherSearchQuery['sort'],
  };
  const { data, isLoading, isError } = useTeacherSearch(query);

  // Carry the child + chosen subjects + level + mode forward so booking is pre-filled.
  function openTeacher(id: string) {
    const p: Record<string, string> = { id };
    if (params.wardId) p.wardId = params.wardId;
    if (chosenSubjectIds.length) p.subjectIds = chosenSubjectIds.join(',');
    if (levelId != null) p.levelId = String(levelId);
    if (params.capability) p.mode = params.capability;
    router.push({ pathname: '/teacher/[id]', params: p });
  }

  return (
    <Screen header={<GreenHeader title="Tutors near you" subtitle="Search results" onBack={() => router.back()} compact />}>
      {isLoading && <Loading text="Finding tutors…" />}
      {isError && <EmptyState icon="account-search-outline" text="Couldn’t load tutors. Try again." />}
      {data && data.length === 0 && (
        <EmptyState icon="account-search-outline" text="No tutors match those filters yet. Try widening your search." />
      )}
      {data && data.length > 0 && <Muted style={{ marginBottom: 2 }}>{data.length} tutor{data.length === 1 ? '' : 's'} found</Muted>}
      {data?.map((t) => {
        const rate = levelRate(t, levelId);
        const strong = strengths(t);
        return (
          <Card key={t.id} onPress={() => openTeacher(t.id)}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Avatar name={t.fullName} uri={t.photoUrl} size={52} />
              <View style={{ flex: 1, gap: 3 }}>
                <View style={styles.rowBetween}>
                  <Text style={styles.h3}>{t.fullName ?? 'Tutor'}</Text>
                  {rate != null ? (
                    <Text style={{ fontFamily: fonts.bold, color: colors.brand, fontSize: 15 }}>{money(rate)}/hr</Text>
                  ) : null}
                </View>
                <Muted>{strong || 'Verified tutor'}</Muted>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Stars value={t.ratingAvg} size={13} />
                  <Muted style={{ fontSize: 12.5 }}>
                    {t.ratingAvg ? t.ratingAvg.toFixed(1) : 'New'}
                    {t.distanceKm != null ? ` · ${t.distanceKm.toFixed(1)} km` : ''}
                  </Muted>
                </View>
                <View style={[styles.row, { marginTop: 2 }]}>
                  {t.badges.slice(0, 2).map((b) => (
                    <Badge key={b.badge} label={BADGE_LABEL[b.badge]} icon="check-decagram" tone="brand" />
                  ))}
                  <Badge label={t.capability === 'both' ? 'In-person · Virtual' : t.capability === 'virtual' ? 'Virtual' : 'In-person'} tone="neutral" />
                </View>
              </View>
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}
