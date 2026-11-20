/**
 * Disputes (Phase 5). Either party may raise a dispute on a session that is
 * `logged` or `verified` (pre-settlement); raising it moves the session to
 * `disputed`, which freezes auto-settlement. Evidence (session log, check-in
 * events, messages) is auto-snapshotted at creation. An admin rules within the
 * window; a monetary ruling posts through the double-entry ledger.
 */
import type { ContractParty, DisputeResolution, DisputeStatus, SessionStatus } from './enums';

export interface DisputeEvidenceDto {
  id: string;
  evidenceType: string; // session_log | checkin | message | statement
  refId: string | null;
  snapshot: Record<string, unknown>;
  createdAt: string;
}

export interface DisputeDto {
  id: string;
  contractId: string;
  sessionId: string | null;
  raisedBy: string;
  raisedRole: ContractParty;
  reason: string;
  status: DisputeStatus;
  resolution: DisputeResolution;
  refundMinor: number;
  resolvedBy: string | null;
  rulingNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

/**
 * What a ruling on this dispute will actually move, computed server-side.
 *
 * It exists because the money a ruling moves depends on the status the session
 * was in when the dispute was raised — a contested "nobody was home" divides
 * only the no-access compensation share, not the whole lesson — and that is not
 * something an admin can be expected to work out from a UUID and an amount.
 * Re-deriving it in the console would put a second copy of the policy in a
 * place that cannot be tested against the ledger, so the server states it and
 * the console renders it.
 */
export interface DisputeSettlementPreviewDto {
  currency: string;
  /** The lesson's full value. null for a contract-level dispute (ops-handled, no ledger effect). */
  sessionAmountMinor: number | null;
  /** The status the session was in when the dispute was raised. */
  statusAtDispute: SessionStatus | null;
  /**
   * The pot this ruling divides between the family and the tutor: the whole
   * lesson for a delivered session, the no-access compensation share for a
   * contested wasted trip. The rest of a no-access lesson never leaves escrow —
   * it stays as the family's credit, exactly as it would have uncontested.
   */
  poolMinor: number;
  /**
   * The largest `refundMinor` a partial refund will accept, inclusive.
   *
   * The two cases differ on purpose. For a delivered lesson, refunding the
   * whole thing IS `full_refund`, so a partial stops one pesewa short. For a
   * contested no-access, refunding the whole compensation share is a distinct
   * ruling from `full_refund` — it returns the tutor's share as cash and leaves
   * the rest of the lesson as escrow credit, where `full_refund` cancels the
   * lesson and refunds all of it — so the full share is allowed.
   */
  maxRefundMinor: number;
  /** Platform commission taken from the tutor's share. 0 for a contested no-access. */
  commissionBps: number;
  /** What the tutor receives if the ruling goes their way (`teacher_favour` / `none`). */
  teacherFavourMinor: number;
  /**
   * What a `full_refund` would actually return to the family: whatever escrow
   * holds for this lesson once every other unsettled lesson's claim is left
   * alone. The whole lesson in a month paid in full; less, or nothing, in a
   * month paid short (decision 2026-11, 7B). Optional only so an older API
   * answers without it; the console then falls back to the lesson's value.
   */
  fullRefundMinor?: number;
}

export interface DisputeDetailDto extends DisputeDto {
  evidence: DisputeEvidenceDto[];
  /** null for a dispute that is already closed, or one with no session. */
  settlement: DisputeSettlementPreviewDto | null;
}

// --- requests ---

export interface OpenDisputeRequest {
  reason: string;
}

export interface AddEvidenceRequest {
  statement: string;
}

export interface ResolveDisputeRequest {
  resolution: DisputeResolution;
  /**
   * Pesewas refunded to the parent. Required for partial_refund, bounded by
   * `DisputeSettlementPreviewDto.maxRefundMinor` — which is NOT always the
   * session amount (a contested no-access divides only the compensation share).
   */
  refundMinor?: number;
  rulingNote?: string;
}

/**
 * Session statuses a party may open a dispute on.
 *
 * `no_access` is here because "nobody was home" is the only money outcome on the
 * platform decided entirely by one party's word. The window is the contract's
 * auto-release window — while the session is still `no_access` and the settle
 * sweep has not paid the compensation out. Afterwards the money is in the
 * tutor's wallet and may already have been withdrawn.
 */
export const DISPUTABLE_STATUSES = ['logged', 'verified', 'no_access'] as const;
