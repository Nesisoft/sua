import type { ContractStatus, UserRole, UserStatus } from './enums';

/**
 * Admin KPI & live-ops dashboard contracts (Phase 5). KPIs are computed
 * aggregations over the transactional/event tables (architecture §9); each is
 * also emitted as a structured `kpi.*` log line for the analytics layer.
 */

export type KpiUnit = 'ratio' | 'hours' | 'count';

export interface KpiDto {
  metric: string;
  value: number;
  unit: KpiUnit;
  sampleSize: number;
  computedAt: string;
}

export interface CompletionRateKpiDto extends KpiDto {
  scheduled: number;
  completed: number; // sessions that reached verified or settled
}

export interface DisputeResolutionKpiDto extends KpiDto {
  resolvedCount: number;
  averageHours: number | null;
}

export interface PayoutSuccessKpiDto extends KpiDto {
  paid: number;
  failed: number;
}

export interface TeacherRetentionKpiDto extends KpiDto {
  approved: number;
  retained: number; // teachers with ≥1 settled session in the window
}

export interface LiveOpsDto {
  openSessions: number;
  recentLate: number;
  recentNoShow: number;
  recentNoAccess: number;
  openDisputes: number;
  openSafeguardingCases: number;
  generatedAt: string;
}

/** Single observability snapshot (Phase 8): KPI values + live-ops + alert counters. */
export interface OpsMetricsDto {
  generatedAt: string;
  completionRate: number;
  disputeResolutionHours: number | null;
  payoutSuccessRate: number;
  teacherRetention: number;
  failedPayouts: number;
  stuckSessions: number;
  /**
   * Sessions the settle sweep has abandoned. Distinct from every other counter
   * here: the ledger still reconciles to zero on these, because the failure is
   * that nothing was posted at all.
   */
  quarantinedSettlements: number;
  /**
   * Money owed back to families and not yet sent. Like the counter above, the
   * ledger reconciles to zero throughout — the books balance whether or not a
   * refund is ever actually paid, so nothing else surfaces these.
   *
   * `refundsStuck` are ones ops tried to send and could not; `refundDriftMinor`
   * is `refund_clearing` minus everything the queue accounts for, so non-zero
   * means an obligation exists in the books with no row to act on.
   */
  refundsOwed: number;
  refundsOwedMinor: number;
  refundsStuck: number;
  refundsStale: number;
  refundDriftMinor: number;
  /**
   * Open safeguarding work past its internal target (an unclaimed case, or one
   * with no outcome recorded). The only counter here whose subject is a child
   * rather than money, and the only one that cannot be reconstructed after the
   * fact — so it leads the alert tiles in the console.
   *
   * These are INTERNAL targets: nothing in `docs/legal` states a response time,
   * and neither app shows one.
   */
  safeguardingOverdue: number;
  /**
   * What the payment gateway holds, and what tutors could withdraw today.
   *
   * Payouts are gateway transfers drawn from this balance, so it is the hard
   * ceiling on everything Sua can pay out. `treasuryBalanceMinor` is `null` when
   * it could not be read — which is NOT zero and must not be shown as empty.
   */
  treasuryBalanceMinor: number | null;
  treasuryWithdrawableMinor: number;
  /** Withdrawals parked because the balance was short. Nothing was sent. */
  payoutsHeldForFunding: number;
  /** True while automatic payouts are switched off (see `PayoutControlDto`). */
  payoutsPaused: boolean;
  /** Withdrawals waiting for an operator: queued while off, or claimed to pay by hand. */
  payoutsAwaitingReview: number;
  liveOps: LiveOpsDto;
}

/**
 * Every manual trigger under `POST /admin/scheduler/*`.
 *
 * This lives in shared, not in the admin client, because a hand-maintained copy
 * drifts silently: `escrow-billing` and `advance-contracts` shipped as routes
 * but were never added to the console's list, so two jobs an operator may need
 * during an incident had no button and nothing failed. `admin-scheduler.routes.spec`
 * asserts this list and the controller's `@Post()` decorators are the same set,
 * in both directions.
 */
export const SCHEDULER_JOBS = [
  'advance-contracts',
  'generate',
  'reminders',
  'timeouts',
  'settle',
  'auto-payouts',
  'escrow-billing',
  'call-off-unpaid',
  'dispatch-notifications',
  'progress',
  'monitor',
  'retention',
  'child-safety-renewal',
  'meeting-rooms',
] as const;

export type SchedulerJob = (typeof SCHEDULER_JOBS)[number];

// --- Directory lookups -------------------------------------------------------
//
// So an operator picks a person or an arrangement by name or phone instead of
// typing a UUID. Several console actions are irreversible (erasing an account,
// refunding escrow) or consequential (assigning a safeguarding case), and the
// id they need is shown nowhere an operator can copy it from — so a typed id was
// both hard to get and easy to get wrong.

/** Shortest search the directory will run. One character matches most of it. */
export const DIRECTORY_MIN_QUERY = 2;

/** Most rows a directory search returns. A picker, not a report. */
export const DIRECTORY_MAX_RESULTS = 20;

/** A person, as the console needs to tell them apart before acting on them. */
export interface DirectoryUserDto {
  id: string;
  fullName: string | null;
  phoneE164: string | null;
  role: UserRole;
  status: UserStatus;
}

/**
 * An arrangement between a family and a tutor, named by the people on it — a
 * contract has no name of its own, and its id means nothing to the person who
 * has to choose it.
 */
export interface DirectoryContractDto {
  id: string;
  status: ContractStatus;
  parentId: string;
  parentName: string | null;
  teacherId: string;
  teacherName: string | null;
  /** First names only, the same privacy-minimal rule every other surface follows. */
  wardNames: string[];
  startDate: string | null;
  /** False for a booking scaffold nobody has agreed to yet. */
  confirmed: boolean;
}

