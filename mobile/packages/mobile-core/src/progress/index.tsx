import { Text, View } from 'react-native';
import type { ProgressSummaryDto } from '@sua/shared';
import { useProgressSummaries } from '../query/hooks';
import { loadState } from '../query/load-state';
import { AlertNote, Badge, Card, EmptyState, IconTile, Muted, SkeletonCard } from '../ui';
import { colors, fonts, styles } from '../theme';

/**
 * Monthly progress reports, for BOTH parties.
 *
 * The tutor writes the session logs these are rolled up from and, until
 * `/me/progress-summaries` became role-aware, could never see the result — a
 * parent could quote a report back at them with nowhere to look it up, and thin
 * logs produced a thin report with no feedback loop saying so. Same component
 * both sides, since it is literally the same document; only the framing copy
 * differs.
 */
export function ProgressSummariesView({ audience }: { audience: 'parent' | 'teacher' }) {
  const summaries = useProgressSummaries();
  const state = loadState(summaries);

  if (state === 'loading') return <SkeletonCard lines={4} />;
  if (state === 'error') {
    return <AlertNote tone="danger">Couldn’t load your reports. Please try again.</AlertNote>;
  }
  const rows = summaries.data ?? [];
  if (rows.length === 0) {
    return (
      <EmptyState
        icon="file-chart-outline"
        text={
          audience === 'teacher'
            ? 'No reports yet. One is written for each child at the end of every month you teach them, from your session logs.'
            : 'No reports yet. A summary is generated at the end of each month of tutoring.'
        }
      />
    );
  }
  return (
    <>
      {audience === 'teacher' ? (
        <Muted style={{ fontSize: 13.5, lineHeight: 19 }}>
          Built from the topics, homework and engagement you record after each lesson — this is what the
          family reads.
        </Muted>
      ) : null}
      {rows.map((s) => (
        <SummaryCard key={s.id} s={s} audience={audience} />
      ))}
    </>
  );
}

function engagementLabel(avg: number | null) {
  if (avg == null) return null;
  return avg <= 1.5 ? 'Low' : avg <= 2.5 ? 'Medium' : 'High';
}

function monthLabel(iso: string) {
  // Parse the YYYY-MM-DD parts by hand: `new Date('2026-09-01')` is UTC midnight
  // and renders as August anywhere behind UTC, which would mislabel the month a
  // report covers.
  const [y, m] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function SummaryCard({ s, audience }: { s: ProgressSummaryDto; audience: 'parent' | 'teacher' }) {
  const engagement = engagementLabel(s.avgEngagement);
  const who = s.wardName ?? (audience === 'teacher' ? 'Your student' : 'Your child');
  return (
    <Card style={{ gap: 12 }}>
      <View style={styles.row}>
        <IconTile icon="file-chart-outline" tone="brandSoft" />
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={styles.h3}>{who}</Text>
          <Muted>{monthLabel(s.periodStart)}</Muted>
        </View>
        {engagement ? <Badge label={engagement} tone="brand" /> : null}
      </View>

      <View style={{ flexDirection: 'row', gap: 20 }}>
        <Stat label="Sessions" value={String(s.sessionsCompleted)} />
        {engagement ? <Stat label="Engagement" value={engagement} /> : null}
      </View>

      {s.summary.narrative ? (
        <Muted style={{ color: colors.inkSoft, fontSize: 14.5, lineHeight: 21 }}>
          {s.summary.narrative}
        </Muted>
      ) : null}

      {s.summary.topics.length > 0 && <Section title="Topics covered" items={s.summary.topics} />}
      {s.summary.homework.length > 0 && <Section title="Homework" items={s.summary.homework} />}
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
      <Text
        style={{
          fontFamily: fonts.semibold,
          fontSize: 12,
          letterSpacing: 0.6,
          textTransform: 'uppercase',
          color: colors.muted,
        }}
      >
        {title}
      </Text>
      {items.map((it, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={{ color: colors.brand }}>•</Text>
          <Text
            style={{ flex: 1, fontFamily: fonts.body, fontSize: 14.5, color: colors.inkSoft, lineHeight: 20 }}
          >
            {it}
          </Text>
        </View>
      ))}
    </View>
  );
}
