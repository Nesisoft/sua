import { maskPii } from '@sua/shared';
import type {
  ConductComplaintDto,
  DisputeDetailDto,
  DisputeDto,
  DisputeEvidenceDto,
  DisputeSettlementPreviewDto,
  ReviewDto,
  SafeguardingCaseDto,
  SafeguardingSeverity,
  SafeguardingStatus,
} from '@sua/shared';
import type {
  ConductComplaint,
  Dispute,
  DisputeEvidence,
  Review,
  SafeguardingCase,
} from '../database/entities';

export function toReviewDto(r: Review): ReviewDto {
  return {
    id: r.id,
    contractId: r.contractId,
    parentId: r.parentId,
    teacherId: r.teacherId,
    rating: r.rating,
    // Masked on the way out too, so a review written before masking existed
    // never shows a phone number either.
    comment: r.comment == null ? null : maskPii(r.comment).masked,
    isPublished: r.isPublished,
    createdAt: r.createdAt.toISOString(),
  };
}

export function toDisputeDto(d: Dispute): DisputeDto {
  return {
    id: d.id,
    contractId: d.contractId,
    sessionId: d.sessionId,
    raisedBy: d.raisedBy,
    raisedRole: d.raisedRole,
    reason: d.reason,
    status: d.status,
    resolution: d.resolution,
    refundMinor: d.refundMinor,
    resolvedBy: d.resolvedBy,
    rulingNote: d.rulingNote,
    createdAt: d.createdAt.toISOString(),
    resolvedAt: d.resolvedAt ? d.resolvedAt.toISOString() : null,
  };
}

export function toEvidenceDto(e: DisputeEvidence): DisputeEvidenceDto {
  return {
    id: e.id,
    evidenceType: e.evidenceType,
    refId: e.refId,
    snapshot: e.snapshot,
    createdAt: e.createdAt.toISOString(),
  };
}

export function toDisputeDetailDto(
  d: Dispute,
  evidence: DisputeEvidence[],
  settlement: DisputeSettlementPreviewDto | null = null,
): DisputeDetailDto {
  return { ...toDisputeDto(d), evidence: evidence.map(toEvidenceDto), settlement };
}

export function toComplaintDto(c: ConductComplaint): ConductComplaintDto {
  return {
    id: c.id,
    teacherId: c.teacherId,
    complainantId: c.complainantId,
    category: c.category,
    detail: c.detail,
    isWelfare: c.isWelfare,
    createdAt: c.createdAt.toISOString(),
  };
}

export function toCaseDto(c: SafeguardingCase): SafeguardingCaseDto {
  return {
    id: c.id,
    teacherId: c.teacherId,
    trigger: c.trigger,
    severity: c.severity as SafeguardingSeverity,
    status: c.status as SafeguardingStatus,
    outcome: c.outcome,
    assignedTo: c.assignedTo,
    createdAt: c.createdAt.toISOString(),
    resolvedAt: c.resolvedAt ? c.resolvedAt.toISOString() : null,
  };
}
