/**
 * Data-protection / Act 843 contracts (Phase 8). Data-subject rights: export
 * (DSAR), right-to-erasure (anonymize while preserving financial/audit records),
 * and consent coverage/withdrawal.
 */
import type { ConsentType, UserRole } from './enums';

export interface ConsentRecordDto {
  consentType: string;
  policyVersion: string;
  granted: boolean;
  onBehalfOfWard: string | null;
  grantedAt: string;
  withdrawnAt: string | null;
}

/** The bundle returned to a data subject. Never includes Ghana Card plaintext. */
export interface DataExportDto {
  generatedAt: string;
  user: {
    id: string;
    role: UserRole;
    phoneE164: string | null;
    email: string | null;
    fullName: string | null;
    status: string;
    createdAt: string;
  };
  teacherProfile: Record<string, unknown> | null;
  parentProfile: Record<string, unknown> | null;
  wards: Record<string, unknown>[];
  consents: ConsentRecordDto[];
  sessions: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  reviews: Record<string, unknown>[];
}

export interface EraseUserResponse {
  userId: string;
  erased: true;
  /** What was scrubbed (for the audit trail / confirmation). */
  anonymized: string[];
  anonymizedAt: string;
}

/** One user still missing a required Act 843 consent. */
export interface ConsentGapDto {
  userId: string;
  role: UserRole;
  missing: ConsentType[];
}

export interface ConsentCoverageDto {
  totalChecked: number;
  gaps: ConsentGapDto[];
}
