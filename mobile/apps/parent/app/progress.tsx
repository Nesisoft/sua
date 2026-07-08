import { Text, View } from 'react-native';
import { router } from 'expo-router';
import {
  Badge,
  Card,
  EmptyState,
  GreenHeader,
  IconTile,
  Loading,
  Muted,
  Screen,
  colors,
  fonts,
  styles,
  useProgressSummaries,
  useWards,
} from '@sua/mobile-core';
import type { ProgressSummaryDto } from '@sua/shared';

function engagementLabel(avg: number | null) {
  if (avg == null) return null;
  return avg <= 1.5 ? 'Low' : avg <= 2.5 ? 'Medium' : 'High';
}
function monthLabel(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export default function Progress() {
  const summaries = useProgressSummaries();
  const wards = useWards();
  const wardName = (id: string) => wards.data?.find((w) => w.id === id)?.fullName ?? 'Your child';

  return (
    <Screen header={<GreenHeader title="Progress" subtitle="Monthly reports" onBack={() => router.back()} compact />}>
      {summaries.isLoading && <Loading />}
      {summaries.data && summaries.data.length === 0 && (
        <EmptyState icon="file-chart-outline" text="No reports yet. A summary is generated at the end of each month of tutoring." />
      )}
      {summaries.data?.map((s) => <SummaryCard key={s.id} s={s} ward={wardName(s.wardId)} />)}
    </Screen>
  );
}

function SummaryCard({ s, ward }: { s: ProgressSummaryDto; ward: string }) {
  const engagement = engagementLabel(s.avgEngagement);
  return (
    <Card style={{ gap: 12 }}>
      <View style={styles.row}>
        <IconTile icon="file-chart-outline" tone="brandSoft" />
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={styles.h3}>{ward}</Text>
          <Muted>{monthLabel(s.periodStart)}</Muted>
        </View>
        {engagement ? <Badge label={engagement} tone="brand" /> : null}
      </View>

      <View style={{ flexDirection: 'row', gap: 20 }}>
        <Stat label="Sessions" value={String(s.sessionsCompleted)} />
        {engagement ? <Stat label="Engagement" value={engagement} /> : null}
      </View>

      {s.summary.narrative ? (
        <Muted style={{ color: colors.inkSoft, fontSize: 14.5, lineHeight: 21 }}>{s.summary.narrative}</Muted>
      ) : null}

      {s.summary.topics.length > 0 && (
        <Section title="Topics covered" items={s.summary.topics} />
      )}
      {s.summary.homework.length > 0 && (
        <Section title="Homework" items={s.summary.homework} />
      )}
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 1 }}>
      <Muted style={{ fontSize: 12 }}>{label}</Muted>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 16, color: colors.ink }}>{value}</Text>
    </View>
  );
}

function Section({ title, items }: { title: string; items: string[] }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase', color: colors.muted }}>
        {title}
      </Text>
      {items.map((it, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={{ color: colors.brand }}>•</Text>
          <Text style={{ flex: 1, fontFamily: fonts.body, fontSize: 14.5, color: colors.inkSoft, lineHeight: 20 }}>{it}</Text>
        </View>
      ))}
    </View>
  );
}
