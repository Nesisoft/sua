import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useApi } from '@/lib/auth';
import { dateTime, formatDuration, money, percent } from '@/lib/format';
import { ErrorState, Loading, PageHeader, Stat } from '@/components/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function Metrics() {
  const api = useApi();
  const metricsQ = useQuery({ queryKey: ['admin', 'metrics'], queryFn: () => api.getMetrics() });
  const approvalQ = useQuery({ queryKey: ['admin', 'approval-kpi'], queryFn: () => api.approvalTimeKpi() });

  const m = metricsQ.data;
  const live = m?.liveOps;
  const fetching = metricsQ.isFetching || approvalQ.isFetching;

  return (
    <>
      <PageHeader
        title="Metrics"
        description="Operational KPIs + live-ops snapshot. Computed over the transactional tables (architecture §9)."
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={fetching}
            onClick={() => {
              void metricsQ.refetch();
              void approvalQ.refetch();
            }}
          >
            <RefreshCw className={cn('size-4', fetching && 'animate-spin')} /> Refresh
          </Button>
        }
      />

      {metricsQ.isLoading ? (
        <Loading label="Loading metrics…" />
      ) : metricsQ.isError ? (
        <ErrorState>Couldn’t load metrics.</ErrorState>
      ) : m ? (
        <>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Key performance</h2>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Stat label="Session completion" value={percent(m.completionRate)} hint="Verified ÷ scheduled" />
            <Stat
              label="Dispute resolution"
              value={m.disputeResolutionHours === null ? '—' : `${m.disputeResolutionHours.toFixed(1)}h`}
              hint="Mean time to rule"
            />
            <Stat label="Payout success" value={percent(m.payoutSuccessRate)} hint="Paid ÷ (paid + failed)" />
            <Stat label="Teacher retention" value={percent(m.teacherRetention)} hint="≥1 verified session" />
            <Stat
              label="Approval time"
              value={approvalQ.data ? formatDuration(approvalQ.data.averageSeconds) : '—'}
              hint={approvalQ.data ? `${approvalQ.data.sampleSize} approved` : 'verification'}
            />
          </div>

          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Alerts</h2>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {/* Leads the tiles deliberately: the only alert here whose subject
                is a child rather than money, and the only one that cannot be
                reconstructed from the ledger after the fact. */}
            <Stat
              label="Safeguarding overdue"
              value={m.safeguardingOverdue}
              hint={
                m.safeguardingOverdue
                  ? 'Past an internal target — open the queue now'
                  : 'All open work inside target'
              }
            />
            <Stat label="Failed payouts" value={m.failedPayouts} hint="Manual fallback queue" />
            {/* While off, every tutor's pay waits on a person: it must not be missed. */}
            <Stat
              label="Automatic payouts"
              value={m.payoutsPaused ? 'Off' : 'On'}
              hint={
                m.payoutsPaused
                  ? `${m.payoutsAwaitingReview} withdrawal(s) waiting for someone`
                  : m.payoutsAwaitingReview
                    ? `${m.payoutsAwaitingReview} being paid by hand`
                    : 'Withdrawals go out as tutors ask'
              }
            />
            <Stat label="Stuck sessions" value={m.stuckSessions} hint="Open beyond the threshold" />
            {/* The one alert reconciliation cannot raise: nothing was posted, so
                the ledger reads clean while a tutor goes unpaid. */}
            <Stat
              label="Unpayable sessions"
              value={m.quarantinedSettlements}
              hint="Settlement gave up — tutor unpaid, escrow locked"
            />
            {/* Also invisible to reconciliation: the books balance whether or not
                a family is ever actually paid, and sending a refund is manual. */}
            <Stat
              label="Refunds to send"
              value={m.refundsOwed}
              hint={
                m.refundsStale
                  ? `${money(m.refundsOwedMinor)} · ${m.refundsStale} waiting too long`
                  : `${money(m.refundsOwedMinor)} owed to families`
              }
            />
            <Stat
              label="Refunds stuck"
              value={m.refundsStuck}
              hint="Could not be sent — family needs chasing"
            />
            <Stat
              label="Refund ledger drift"
              value={m.refundDriftMinor === 0 ? 'Balanced' : money(m.refundDriftMinor)}
              hint="Money owed with no row to act on"
            />
          </div>

          {live && (
            <>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                Live ops · last 24h
              </h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Stat label="Open sessions" value={live.openSessions} />
                <Stat label="Teacher late" value={live.recentLate} />
                <Stat label="Teacher no-show" value={live.recentNoShow} />
                <Stat label="Parent not available" value={live.recentNoAccess} />
                <Stat label="Open disputes" value={live.openDisputes} />
                <Stat label="Open safeguarding" value={live.openSafeguardingCases} />
              </div>
              <p className="mt-4 text-xs text-muted-foreground">Snapshot generated {dateTime(m.generatedAt)}.</p>
            </>
          )}
        </>
      ) : null}
    </>
  );
}
