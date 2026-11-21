/**
 * Mutual contract amendments (Phase 7, architecture §2.10/§5.4). Either party
 * proposes a change to a live contract; it takes effect only once the
 * counter-party approves, then applies to `contract_subjects` and future
 * generated sessions. Mirrors the `contract_amendments` table in
 * docs/sua_engine_init.sql. `amendment_type`/`status` are free TEXT in the
 * schema; these are the controlled vocabularies the application uses.
 */
import type { DeliveryMode } from './enums';

export const AMENDMENT_TYPES = [
  'mode_change',
  'schedule_change',
  'rate_change',
  'ward_add',
  'contract_cancellation',
] as const;
export type AmendmentType = (typeof AMENDMENT_TYPES)[number];

/** Which party a contract cancellation is attributed to (drives the penalty rule). */
export const CANCELLATION_INITIATORS = ['parent', 'teacher'] as const;
export type CancellationInitiator = (typeof CANCELLATION_INITIATORS)[number];

export const AMENDMENT_STATUSES = [
  'proposed',
  'approved',
  'rejected',
  'applied',
  'cancelled',
] as const;
export type AmendmentStatus = (typeof AMENDMENT_STATUSES)[number];

/** A weekday slot for a schedule_change (weekday 0=Sun … 6=Sat, matching sessions). */
export interface AmendmentScheduleSlot {
  weekday: number;
  startTime: string; // 'HH:MM' or 'HH:MM:SS'
  durationMinutes: number;
}

/** Proposed new values, shape depends on `amendmentType`. */
export interface ModeChangePayload {
  contractSubjectId: string;
  mode: DeliveryMode;
}
export interface ScheduleChangePayload {
  contractSubjectId: string;
  schedules: AmendmentScheduleSlot[];
}
export interface RateChangePayload {
  contractSubjectId: string;
  hourlyRateMinor: number;
}
/** Contract-level cancellation — no contract_subject; an optional free-text reason. */
export interface ContractCancellationPayload {
  reason?: string;
}
export type AmendmentPayload =
  | ModeChangePayload
  | ScheduleChangePayload
  | RateChangePayload
  | ContractCancellationPayload;

export interface ContractAmendmentDto {
  id: string;
  contractId: string;
  contractSubjectId: string | null;
  requestedBy: string;
  amendmentType: AmendmentType;
  changePayload: Record<string, unknown>;
  status: AmendmentStatus;
  respondedBy: string | null;
  respondedAt: string | null;
  appliedAt: string | null;
  createdAt: string;
}

// --- requests ---

export interface ProposeAmendmentRequest {
  amendmentType: AmendmentType;
  changePayload: AmendmentPayload;
}

export interface RespondAmendmentRequest {
  decision: 'approve' | 'reject';
}

/** Admin-forced contract cancellation (bypasses counter-party approval). */
export interface AdminCancelContractRequest {
  /** Which party the cancellation is on behalf of. (No penalty since decision 2026-11.) */
  initiatedBy: CancellationInitiator;
  reason?: string;
}

/** Admin cancellation of a single scheduled/reminded session. */
export interface AdminCancelSessionRequest {
  reason?: string;
}

/**
 * "Stop after this month" on a rolling arrangement (decision 2026-11). Either
 * party may choose it, with no approval: lessons carry on to the end of the
 * month, then the arrangement ends and any money not used is refunded. The one
 * who chose it can change their mind until that day.
 */
export interface ContractStopDto {
  contractId: string;
  /** The day the arrangement ends ('YYYY-MM-DD'), or null while it rolls on. */
  stopsOn: string | null;
  /** Who chose to stop it, when it was stopped this way. */
  requestedBy: 'parent' | 'teacher' | null;
  /** This caller may choose to stop it after this month. */
  canStop: boolean;
  /** This caller chose the stop and it has not happened yet. */
  canUndo: boolean;
}
