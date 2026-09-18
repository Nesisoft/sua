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
  liveOps: LiveOpsDto;
}
