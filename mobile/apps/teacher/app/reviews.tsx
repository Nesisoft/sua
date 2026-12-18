import { View } from 'react-native';
import { router } from 'expo-router';
import {
  Body,
  Card,
  EmptyState,
  GreenHeader,
  Loading,
  Muted,
  ReportReviewButton,
  Screen,
  Stars,
  colors,
  fonts,
  useAuth,
  useProfile,
  useTeacherReviews,
} from '@sua/mobile-core';

export default function Reviews() {
  const userId = useAuth((s) => s.session?.userId);
  const profile = useProfile();
  const reviews = useTeacherReviews(userId);

  const header = <GreenHeader title="Your reviews" onBack={() => router.back()} compact />;

  if (reviews.isLoading) {
    return (
      <Screen header={header}>
        <Loading text="Loading reviews…" />
      </Screen>
    );
  }

  const list = reviews.data?.reviews ?? [];
  const count = reviews.data?.count ?? list.length;
  const avg = reviews.data?.ratingAvg ?? profile.data?.ratingAvg ?? 0;

  // rating distribution (5 → 1)
  const buckets = [5, 4, 3, 2, 1].map((star) => ({
    star,
    n: list.filter((r) => Math.round(r.rating) === star).length,
  }));
  const max = Math.max(1, ...buckets.map((b) => b.n));

  return (
    <Screen header={header}>
      <Card style={{ flexDirection: 'row', gap: 20, alignItems: 'center' }}>
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Body style={{ fontFamily: fonts.display, fontSize: 44, color: colors.brand, letterSpacing: -1 }}>
            {avg ? avg.toFixed(1) : '—'}
          </Body>
          <Stars value={avg} size={16} />
          <Muted>
            {count} review{count === 1 ? '' : 's'}
          </Muted>
        </View>
        <View style={{ flex: 1, gap: 6 }}>
          {buckets.map((b) => (
            <View key={b.star} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Muted style={{ width: 12 }}>{b.star}</Muted>
              <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: colors.sand, overflow: 'hidden' }}>
                <View style={{ width: `${(b.n / max) * 100}%`, height: 8, backgroundColor: colors.brand, borderRadius: 4 }} />
              </View>
            </View>
          ))}
        </View>
      </Card>

      {list.length === 0 ? (
        <EmptyState icon="star-outline" text="No reviews yet. They appear after your first verified sessions." />
      ) : (
        list.map((r) => (
          <Card key={r.id}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Body style={{ fontFamily: fonts.semibold }}>Verified parent</Body>
              <Stars value={r.rating} />
            </View>
            {r.comment ? <Muted style={{ fontSize: 14.5, lineHeight: 21, color: colors.inkSoft }}>“{r.comment}”</Muted> : null}
            {/* Families see these on your profile. One that breaks Sua's rules
                for reviews can be reported; Sua decides whether it comes down. */}
            <View style={{ alignItems: 'flex-end' }}>
              <ReportReviewButton reviewId={r.id} />
            </View>
          </Card>
        ))
      )}
    </Screen>
  );
}
