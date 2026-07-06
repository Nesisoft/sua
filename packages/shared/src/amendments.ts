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
] as const;
export type AmendmentType = (typeof AMENDMENT_TYPES)[number];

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
export type AmendmentPayload = ModeChangePayload | ScheduleChangePayload | RateChangePayload;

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
