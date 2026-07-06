/**
 * Conduct complaints & safeguarding cases (Phase 5). Complaints feed two
 * child-safety triggers: a welfare/safety complaint escalates same-day (senior
 * escalation, freezes the teacher's contracts); 3 conduct complaints in 30 days
 * auto-pause the profile (dropped from discovery, new bookings blocked).
 */
import type {
  ConductComplaintCategory,
  SafeguardingOutcome,
  SafeguardingSeverity,
  SafeguardingStatus,
} from './enums';

export interface ConductComplaintDto {
  id: string;
  teacherId: string;
  complainantId: string | null;
  category: string;
  detail: string | null;
  isWelfare: boolean;
  createdAt: string;
}

export interface SafeguardingCaseDto {
  id: string;
  teacherId: string;
  trigger: string;
  severity: SafeguardingSeverity;
  status: SafeguardingStatus;
  outcome: string | null;
  assignedTo: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface SafeguardingCaseDetailDto extends SafeguardingCaseDto {
  complaints: ConductComplaintDto[];
}

// --- requests ---

export interface CreateComplaintRequest {
  teacherId: string;
  category: ConductComplaintCategory;
  detail?: string;
}

export interface AssignCaseRequest {
  assignedTo: string;
}

export interface ResolveSafeguardingRequest {
  outcome: SafeguardingOutcome;
  note?: string;
}
