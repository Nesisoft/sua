/**
 * Disputes (Phase 5). Either party may raise a dispute on a session that is
 * `logged` or `verified` (pre-settlement); raising it moves the session to
 * `disputed`, which freezes auto-settlement. Evidence (session log, check-in
 * events, messages) is auto-snapshotted at creation. An admin rules within the
 * window; a monetary ruling posts through the double-entry ledger.
 */
import type { ContractParty, DisputeResolution, DisputeStatus } from './enums';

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

export interface DisputeDetailDto extends DisputeDto {
  evidence: DisputeEvidenceDto[];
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
  /** Pesewas refunded to the parent. Required (0 < R < gross) for partial_refund. */
  refundMinor?: number;
  rulingNote?: string;
}
