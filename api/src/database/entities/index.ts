import { AuditLog } from './audit.entities';
import {
  CalendarException,
  Currency,
  CurriculumLevel,
  FeeRule,
  PricingBand,
  Subject,
} from './catalog.entities';
import { Consent } from './compliance.entities';
import { User, UserDevice } from './identity.entities';
import { LedgerAccount } from './ledger.entities';
import {
  SafetyDeclaration,
  TeacherBadge,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  VerificationReview,
} from './teacher.entities';

export * from './audit.entities';
export * from './catalog.entities';
export * from './compliance.entities';
export * from './identity.entities';
export * from './ledger.entities';
export * from './teacher.entities';

/** All entities the application code reads/writes. */
export const ALL_ENTITIES = [
  User,
  UserDevice,
  Consent,
  AuditLog,
  Currency,
  CurriculumLevel,
  Subject,
  PricingBand,
  FeeRule,
  CalendarException,
  LedgerAccount,
  TeacherProfile,
  TeacherSubject,
  TeacherDocument,
  TeacherReference,
  VerificationReview,
  SafetyDeclaration,
  TeacherBadge,
];
