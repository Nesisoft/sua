import { ContractAmendment } from './amendment.entities';
import { AuditLog } from './audit.entities';
import {
  Booking,
  Contract,
  ContractSchedule,
  ContractSubject,
  ContractSubjectTopic,
  ContractWard,
} from './booking.entities';
import {
  CalendarException,
  Currency,
  CurriculumLevel,
  FeeRule,
  PricingBand,
  Subject,
} from './catalog.entities';
import { Consent } from './compliance.entities';
import { Conversation, Message } from './comms.entities';
import { User, UserDevice } from './identity.entities';
import { LedgerAccount, LedgerEntry, LedgerTransaction } from './ledger.entities';
import { Notification } from './notification.entities';
import { ParentProfile, Ward } from './parent.entities';
import { ProgressSummary } from './progress.entities';
import { Payment } from './payment.entities';
import {
  CheckinToken,
  Session,
  SessionEvent,
  SessionLog,
} from './session.entities';
import {
  SafetyDeclaration,
  TeacherAvailability,
  TeacherBadge,
  TeacherDocument,
  TeacherLevel,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  VerificationReview,
} from './teacher.entities';
import {
  ConductComplaint,
  Dispute,
  DisputeEvidence,
  Review,
  SafeguardingCase,
  WelfareReport,
} from './trust.entities';
import { EscrowHold, Payout, PayoutPreference } from './wallet.entities';
import { WardDevice } from './ward-device.entities';

export * from './amendment.entities';
export * from './audit.entities';
export * from './booking.entities';
export * from './catalog.entities';
export * from './compliance.entities';
export * from './comms.entities';
export * from './identity.entities';
export * from './ledger.entities';
export * from './notification.entities';
export * from './parent.entities';
export * from './payment.entities';
export * from './progress.entities';
export * from './session.entities';
export * from './teacher.entities';
export * from './trust.entities';
export * from './wallet.entities';
export * from './ward-device.entities';

/** All entities the application code reads/writes. */
export const ALL_ENTITIES = [
  ContractAmendment,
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
  TeacherLevel,
  TeacherAvailability,
  TeacherDocument,
  TeacherReference,
  VerificationReview,
  SafetyDeclaration,
  TeacherBadge,
  ParentProfile,
  Ward,
  Booking,
  Contract,
  ContractWard,
  ContractSubject,
  ContractSubjectTopic,
  ContractSchedule,
  Payment,
  Session,
  SessionEvent,
  CheckinToken,
  SessionLog,
  WardDevice,
  Notification,
  Conversation,
  Message,
  ProgressSummary,
  LedgerTransaction,
  LedgerEntry,
  EscrowHold,
  Payout,
  PayoutPreference,
  Review,
  Dispute,
  DisputeEvidence,
  ConductComplaint,
  SafeguardingCase,
  WelfareReport,
];
