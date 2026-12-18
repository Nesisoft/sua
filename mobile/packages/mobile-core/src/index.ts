// Config + runtime
export * from './config';
export * from './runtime';
export * from './app-identity';
export * from './discovery/visibility';
export { PaymentDueCard, UnpaidWorkCard } from './billing';
export {
  amountDue,
  billingPrompt,
  billingUrgency,
  formatDeadline,
  formatDueDate,
  monthName,
  tutorBillingPrompt,
  tutorBillingUrgency,
} from './billing/prompt';
export type {
  BillingPrompt,
  BillingUrgency,
  TutorBillingPrompt,
  TutorBillingUrgency,
} from './billing/prompt';
export { AuthBrand, WrongAppHelp } from './brand';
export { SuaProvider, useApi, useAuth } from './provider';

// API client
export { SuaApi } from './api/client';
export { ApiError, isTimeoutError, isWrongAppError } from './api/errors';
export type { AuthSession, Registration, CatalogSubject, SignedUpload, CatalogFeeRule, CatalogLevel, CatalogPricingBand } from './api/client';

// Auth
export { createAuthStore } from './auth/store';
export type { AuthState, AuthStore } from './auth/store';
export { secureTokenStorage, memoryTokenStorage } from './auth/storage';
export type { TokenStorage, PersistedSession } from './auth/storage';

// Query
export * from './query/keys';
export * from './query/load-state';
export * from './query/hooks';

// Onboarding domain
export * from './onboarding/steps';

// Utils
export * from './utils/format';

// Theme + UI
export * from './theme';
export * from './ui';

// Trust & safety (disputes + complaints)
export * from './trust';

// Contract amendments (shared panel)
export * from './contracts';

// Self-serve account deletion (Act 843 + store requirement)
export * from './account';

// Unified inbox (messages + alerts)
export * from './inbox';
// Where a notification opens: shared by the inbox and a tapped push.
export { notificationHref, ALERTS_HREF } from './inbox/routes';
export type { InboxApp } from './inbox/routes';
export * from './progress';

// Published legal documents (Terms, Privacy) — readable in-app.
export * from './legal';
// The launch gate when a published document changes materially (Act 843).
export { ReconsentGate } from './legal/reconsent';

// Virtual sessions: where the lesson actually happens.
export * from './meeting';
export * from './checkin';
export * from './profile-photo';

// Device adapters
export * from './devices/uploader';
export { QrView, CheckinScanner, CheckinCapture, ManualCodeEntry, formatCheckinCode } from './devices/qr';
export { registerForPush, usePushTaps } from './devices/push';
export { tapFromResponse, tapIsFor, DEFAULT_TAP_ACTION } from './devices/push-tap';
export type { PushTap } from './devices/push-tap';
// Reading the device's position. The tutor app turns a fix into a COARSE
// geohash cell for its service area; the parent app pins a lesson location.
export { getCurrentFix, isPreciseEnough, ACCEPTABLE_ACCURACY_METRES } from './devices/location';
export type { Fix, FixResult } from './devices/location';

// The one route a user can always reach — works signed out.
export { HelpView } from './support';
export type { HelpRoutes } from './support';
export { EmergencyContacts, EmergencyContactsList, useEmergencyContacts } from './support/emergency';
