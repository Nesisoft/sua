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
  WelfareReportCategory,
  WelfareReportOutcome,
  WelfareReportStatus,
} from './enums';

export interface ConductComplaintDto {
  id: string;
  teacherId: string;
  complainantId: string | null;
  category: string;
  detail: string | null;
  isWelfare: boolean;
  createdAt: string;
  /** Resolved by the admin list so an operator reads a name, not a UUID. */
  teacherName?: string | null;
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

// --- welfare reports (a concern about a child or household) -----------------

export interface CreateWelfareReportRequest {
  category: WelfareReportCategory;
  /** Free-text narrative. Encrypted at rest; only shown on the admin detail view. */
  detail: string;
  contractId?: string;
  wardId?: string;
}

export interface WelfareReportDto {
  id: string;
  reporterId: string;
  reporterName: string | null;
  contractId: string | null;
  wardId: string | null;
  wardName: string | null;
  category: WelfareReportCategory;
  status: WelfareReportStatus;
  assignedTo: string | null;
  outcome: WelfareReportOutcome | null;
  createdAt: string;
  resolvedAt: string | null;
}

/** The queue listing deliberately omits `detail` — it is need-to-know only. */
export interface WelfareReportDetailDto extends WelfareReportDto {
  detail: string;
  resolutionNote: string | null;
}

export interface ResolveWelfareReportRequest {
  outcome: WelfareReportOutcome;
  note?: string;
}
