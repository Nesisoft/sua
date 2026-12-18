import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ReportConcernButton,
  ReportReviewButton,
  Avatar,
  Badge,
  Button,
  Card,
  GreenHeader,
  Loading,
  Muted,
  Screen,
  SectionTitle,
  Stars,
  colors,
  fonts,
  humanize,
  money,
  styles,
  useAuth,
  useTeacher,
  useTeacherReviews,
} from '@sua/mobile-core';
import type { BadgeType, PublicTeacherDto } from '@sua/shared';

const BADGE_LABEL: Record<BadgeType, string> = {
  verified: 'Verified',
  ges_licensed: 'GES Licensed',
  school_verified: 'School-Verified',
  community_referred: 'Community-Referred',
};

/** Per-session model: the tutor's rate for the searched level (or their lowest). */
function levelRate(t: PublicTeacherDto, levelId?: number) {
  const rows = t.levels.filter((l) => levelId == null || l.levelId === levelId).map((l) => l.hourlyRateMinor);
  return rows.length ? Math.min(...rows) : null;
}

export default function TeacherProfile() {
  const { id: idParam, wardId, subjectIds, levelId: levelIdParam, mode } = useLocalSearchParams<{
    id: string;
    wardId?: string;
    subjectIds?: string;
    levelId?: string;
    mode?: string;
  }>();
  const id = String(idParam ?? '');
  const levelId = levelIdParam ? Number(levelIdParam) : undefined;
  const teacher = useTeacher(id);
  const reviews = useTeacherReviews(id);
  const userId = useAuth((s) => s.session?.userId);

  // Pre-fill the booking wizard when the parent came via the child-first Find flow.
  function book() {
    const p: Record<string, string> = { teacherId: id };
    if (wardId) p.wardId = wardId;
    if (subjectIds) p.subjectIds = subjectIds;
    if (levelId != null) p.levelId = String(levelId);
    if (mode) p.mode = mode;
    router.push({ pathname: '/booking/[teacherId]', params: p });
  }

  if (teacher.isLoading || !teacher.data) {
    return (
      <Screen header={<GreenHeader title="Tutor" onBack={() => router.back()} compact />}>
        <Loading />
      </Screen>
    );
  }
  const t = teacher.data;
  const rate = levelRate(t, levelId);
  const subjectNames = [...new Set(t.subjects.map((s) => s.subjectName))].join(' · ');
  const delivery = t.capability === 'both' ? 'In-person · Virtual' : humanize(t.capability);

  return (
    <Screen header={<GreenHeader title={t.fullName ?? 'Tutor'} subtitle="Verified tutor" onBack={() => router.back()} compact />}>
      <Card style={{ alignItems: 'center', gap: 8 }}>
        <Avatar name={t.fullName} uri={t.photoUrl} size={72} />
        <Text style={styles.h2}>{t.fullName ?? 'Tutor'}</Text>
        <Muted>{subjectNames}</Muted>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Stars value={t.ratingAvg} size={15} />
          <Muted>{t.ratingAvg ? `${t.ratingAvg.toFixed(1)} · ${reviews.data?.count ?? 0} reviews` : 'New tutor'}</Muted>
        </View>
        <View style={[styles.row, { justifyContent: 'center' }]}>
          {t.badges.map((b) => (
            <Badge key={b.badge} label={BADGE_LABEL[b.badge]} icon="check-decagram" tone="brand" />
          ))}
        </View>
      </Card>

      <Card style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
        <Stat value={rate != null ? money(rate) : '—'} label="per hour" />
        <Stat value={t.yearsExperience != null ? `${t.yearsExperience} yrs` : '—'} label="experience" />
        <Stat value={delivery} label="delivery" />
      </Card>

      {t.bio ? (
        <>
          <SectionTitle>About</SectionTitle>
          <Card>
            <Muted style={{ fontSize: 14.5, lineHeight: 21, color: colors.inkSoft }}>{t.bio}</Muted>
          </Card>
        </>
      ) : null}

      {reviews.data && reviews.data.reviews.length > 0 && (
        <>
          <SectionTitle>Recent reviews</SectionTitle>
          {reviews.data.reviews.slice(0, 3).map((r) => (
            <Card key={r.id}>
              <Stars value={r.rating} />
              {r.comment ? <Muted style={{ color: colors.inkSoft, fontSize: 14.5, lineHeight: 21 }}>“{r.comment}”</Muted> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Muted style={{ fontSize: 12 }}>— Verified parent</Muted>
                {/* Not on the parent's own review: you don't report yourself. */}
                {r.parentId !== userId ? <ReportReviewButton reviewId={r.id} /> : null}
              </View>
            </Card>
          ))}
        </>
      )}

      <View style={{ marginTop: 6 }}>
        <Muted style={{ textAlign: 'center', marginBottom: 6 }}>
          {rate != null ? `From ${money(rate)}/hr` : 'Contact for rates'}
        </Muted>
        <Button title="Book this tutor" primary icon="calendar-check" onPress={book} />
        {/* Reachable without a booking or a session — a parent may be worried
            about a tutor they are only considering, or one whose sessions have
            not started. */}
        <ReportConcernButton teacherId={id} label="Report a concern about this tutor" />
      </View>
    </Screen>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ alignItems: 'center', gap: 2 }}>
      <Text style={{ fontFamily: fonts.displaySemi, fontSize: 17, color: colors.ink }}>{value}</Text>
      <Muted style={{ fontSize: 12 }}>{label}</Muted>
    </View>
  );
}
