/**
 * Communication & notifications (Phase 6) contracts.
 *
 * - In-app messaging: a per-contract, PII-masked parent↔teacher thread.
 * - Notification fan-out: the `notifications` rows Phases 3–5 queue are dispatched
 *   over FCM push (primary) with a Hubtel SMS fallback for critical templates.
 * - Monthly progress summaries rolled from session logs for the parent.
 *
 * These mirror the `conversations`, `messages`, `notifications`, and
 * `progress_summaries` tables in docs/sua_engine_init.sql.
 */
import type { NotificationChannel, NotificationStatus } from './enums';

// --- Messaging ---

export interface MessageDto {
  id: string;
  conversationId: string;
  senderId: string;
  /** Already PII-masked server-side; safe to render as-is. */
  body: string;
  readAt: string | null;
  createdAt: string;
}

export interface ConversationDto {
  id: string;
  contractId: string;
  createdAt: string;
}

export interface ConversationListItem extends ConversationDto {
  lastMessage: MessageDto | null;
  unreadCount: number;
  /** The other party's display name (the tutor for a parent, the parent for a tutor). */
  counterpartName?: string;
  /**
   * The other party's approved photo, when they have one.
   *
   * Null whenever the counterpart is a PARENT — only tutors have photos — so a
   * tutor's own inbox falls back to the generic glyph. That is the design, not
   * a gap.
   */
  counterpartPhotoUrl?: string | null;
}

export interface SendMessageRequest {
  body: string;
}

export interface MessagesResponse {
  conversation: ConversationDto;
  messages: MessageDto[];
}

// --- Notifications ---

export interface NotificationDto {
  id: string;
  channel: NotificationChannel;
  template: string;
  payload: Record<string, unknown>;
  status: NotificationStatus;
  createdAt: string;
  sentAt: string | null;
  /**
   * The same text the push banner carries, rendered server-side.
   *
   * The in-app inbox used to show a static per-template title and a timestamp
   * and nothing else — so the surface people actually read notifications on was
   * the LEAST informative of the three. Rendered at READ time, not stored, so a
   * relative phrase ("tomorrow at 4:00pm") is never stale.
   *
   * Optional because an older server will not send it; the client falls back to
   * its own per-template title.
   */
  title?: string;
  body?: string;
}

/** Refresh the current device's FCM push token (rotates on the client). */
export interface RegisterDeviceRequest {
  platform: 'ios' | 'android' | 'web';
  pushToken?: string;
  label?: string;
}

/**
 * Sign out. `pushToken` is this phone's push token, when it registered one: the
 * server forgets it for the signed-in account, so the phone stops receiving that
 * account's notifications. Optional, so a build that predates it still signs out.
 */
export interface LogoutRequest {
  refreshToken: string;
  pushToken?: string;
}

/**
 * Every notification template the platform emits. Free TEXT in the schema; this
 * is the controlled vocabulary the application uses. Keep in lock-step with the
 * `template:` values recorded across the services.
 */
export const NOTIFICATION_TEMPLATES = [
  'session_reminder',
  'meeting_link_missing',
  'teacher_late',
  'teacher_no_show',
  'session_no_access',
  'session_log_submitted',
  'ward_opened_session',
  'review_received',
  // Reporting and hiding reviews (Apple guideline 1.2). The author is told when
  // Sua takes their review down or puts it back; whoever reported it is told
  // Sua looked, and what it decided.
  'review_removed',
  'review_restored',
  'review_report_decided',
  'dispute_opened',
  'dispute_withdrawn',
  'dispute_resolved',
  'account_suspended',
  'account_reinstated',
  'account_safeguarding_action',
  'safeguarding_complaint_threshold',
  'safeguarding_welfare_escalation',
  'message_received',
  'progress_summary_ready',
  'amendment_proposed',
  'amendment_responded',
  'contract_cancelled',
  'session_cancelled',
  // A public holiday Sua's ops team has entered: that day's lessons are taken
  // off the timetable (and put back if the holiday is removed).
  'holiday_no_lessons',
  'holiday_lessons_restored',
  'sessions_paused_safeguarding',
  'contract_ended_safeguarding',
  'sessions_resumed',
  'ward_joined_session',
  'ops_stuck_session',
  'ops_settlement_stuck',
  'ops_refund_backlog',
  'ops_treasury_short',
  'ops_payouts_failed',
  'ops_payouts_paused',
  'ops_payouts_resumed',
  'ops_payment_unmatched',
  'ops_welfare_report',
  'ops_safeguarding_overdue',
  'ops_teacher_photo_pending',
  'ops_review_reported',
  'welfare_report_resolved',
  'photo_approved',
  'photo_rejected',
  'escrow_funding_due',
  'escrow_overdue',
  'escrow_balance_due',
  'sessions_paused_unpaid',
  'lesson_called_off_unpaid',
  'contract_ended_unpaid',
  'contract_ended',
  'contract_stopping',
  'contract_stop_withdrawn',
  'payment_received',
  'session_earned',
  'payout_paid',
  'payout_failed',
  'payout_cancelled',
  'refund_owed',
  'refund_paid',
  'booking_matched',
  'booking_rejected',
  'verification_approved',
  'verification_reopened',
  'child_safety_resign_needed',
  'child_safety_resign_overdue',
  'verification_rejected',
  'verification_more_info',
  'lesson_location_needed',
  'lesson_location_suggested',
  'lesson_location_suggestion_approved',
  'lesson_location_suggestion_rejected',
  'contact_shared',
  'session_resolved_no_log',
  // Sua's own Google Meet rooms (MEETING_ROOM_PROVIDER=google, migration 0020).
  'lesson_room_ready',
  'lesson_room_changed',
  'ops_meeting_room_failed',
] as const;
export type NotificationTemplate = (typeof NOTIFICATION_TEMPLATES)[number];

/**
 * Templates important enough to fall back to SMS (Hubtel) when a push token is
 * missing or the push send fails — time-critical, money, or safety alerts. The
 * rest are push/in-app only (e.g. chat, reviews, informational updates).
 */
export const CRITICAL_NOTIFICATION_TEMPLATES: readonly NotificationTemplate[] = [
  'session_reminder',
  'lesson_location_needed',
  // The tutor has been there and says the pin is wrong. Critical because an
  // unfindable house becomes `no_access`, which pays a share of a lesson nobody
  // taught out of this family's escrow — a parent who never sees this keeps
  // paying for it. The two REPLIES to a suggestion are deliberately NOT
  // critical: they need no action, and SMS-ing them would spend the gateway
  // minute-budget that interactive OTP logins share.
  'lesson_location_suggested',
  'meeting_link_missing',
  'teacher_late',
  'teacher_no_show',
  'session_no_access',
  'dispute_opened',
  'dispute_resolved',
  'account_suspended',
  'account_safeguarding_action',
  'safeguarding_complaint_threshold',
  'safeguarding_welfare_escalation',
  // A family must not send their child to, or wait at home for, a session that
  // is no longer happening — these reach them even with no push token.
  'sessions_paused_safeguarding',
  'contract_ended_safeguarding',
  'sessions_resumed',
  'ops_stuck_session',
  // Sua has stepped in on a lesson with no write-up. The family has a limited
  // window to say it did not happen, and after that the money is the tutor's —
  // so this has to reach them even with no push token.
  'session_resolved_no_log',
  // Money has stopped moving for a specific session and reconciliation still
  // reads clean, so nothing else will ever surface it.
  'ops_settlement_stuck',
  // Money owed to a family that nobody is sending. Nothing else surfaces it —
  // the books balance whether or not a refund is ever paid.
  'ops_refund_backlog',
  'ops_treasury_short',
  'ops_payouts_failed',
  // Every tutor's pay has stopped on one operator's say-so. The rest of the team
  // must know even with no push token, or a forgotten switch costs a week of pay.
  // (`ops_payouts_resumed` is deliberately NOT here: good news can wait for the inbox.)
  'ops_payouts_paused',
  // Money is in the gateway balance and nobody has been credited for it. The
  // ledger cannot surface it — there is no row to reconcile against.
  'ops_payment_unmatched',
  // A child-welfare concern must reach an on-call admin even with no push token.
  'ops_welfare_report',
  // The child-safety backstop. If push is unavailable this is precisely the
  // alert that must still land — an overdue welfare report is the one failure
  // that cannot be reconstructed after the fact.
  'ops_safeguarding_overdue',
  // Someone has reported a review. Admins have no app to read an in-app alert
  // in, and Apple expects reports to be acted on promptly. Sent once per review
  // until it is decided, however many people report it.
  'ops_review_reported',
  // Money and continuity: a family must know a payment is due before lessons
  // stop, and both sides must know the moment they do.
  'escrow_funding_due',
  'escrow_overdue',
  // An earlier month still owes for lessons already taught: the tutor cannot be
  // paid for them until the family settles it. Sent at most weekly per month.
  'escrow_balance_due',
  'sessions_paused_unpaid',
  // Every lesson is paid for before it happens (decision 2026-11): a tutor must
  // learn a lesson is off before they set out, and a family that it is off and
  // when the arrangement ends if nothing is paid.
  'lesson_called_off_unpaid',
  'contract_ended_unpaid',
  // The other side is stopping after this month: plans change on both sides.
  'contract_stopping',
  // Money leaving or arriving, and the decisions that gate someone earning at
  // all. `session_earned` is deliberately NOT here — it fires per session and
  // the tutor sees it in their wallet; SMS-ing every lesson would burn the
  // gateway budget that OTP logins share.
  'payment_received',
  'payout_paid',
  'payout_failed',
  // A withdrawal they asked for is not coming; the money is back in their balance.
  'payout_cancelled',
  'refund_owed',
  'refund_paid',
  'booking_matched',
  'booking_rejected',
  'verification_approved',
  // A tutor locked out of earning by a rejection must learn it is being looked
  // at again — they have no other way to find out.
  'verification_reopened',
  // A revised Child Safety policy to re-sign (decision 6B). The tutors who most
  // need this are the ones who rarely open the app, and missing it hides them
  // from new families once the grace runs out.
  'child_safety_resign_needed',
  'child_safety_resign_overdue',
  'verification_rejected',
  'verification_more_info',
  // The old room no longer opens. Someone who misses this goes to a dead room
  // and the lesson is lost, so it falls back to SMS. (`lesson_room_ready` is
  // deliberately NOT here: the room is also on every lesson in the app.)
  'lesson_room_changed',
  // An online arrangement has no room and Sua cannot create one: nobody can
  // attend until someone fixes it.
  'ops_meeting_room_failed',
];

export function isCriticalTemplate(template: string): boolean {
  return (CRITICAL_NOTIFICATION_TEMPLATES as readonly string[]).includes(template);
}

// --- Progress summaries ---

export interface ProgressSummaryContent {
  topics: string[];
  homework: string[];
  narrative: string;
}

export interface ProgressSummaryDto {
  id: string;
  contractId: string;
  wardId: string;
  periodStart: string;
  periodEnd: string;
  sessionsCompleted: number;
  avgEngagement: number | null;
  summary: ProgressSummaryContent;
  generatedAt: string;
  /**
   * The child's FIRST name — privacy-minimal, the same rule `SessionDto.wardName`
   * follows. Resolved server-side so the tutor's app can label a report without
   * `GET /parents/me/wards`, which is parent-only and always will be.
   */
  wardName?: string | null;
}

// --- USSD (tier-3 low-tech, feature phones) ---

/** Hubtel USSD callback shape (subset we rely on). */
export interface UssdRequest {
  sessionId: string;
  msisdn: string;
  /** 'Initiation' for the first dial, 'Response' for subsequent menu input. */
  type?: string;
  message?: string;
  serviceCode?: string;
}

export interface UssdResponse {
  /** 'Response' keeps the session open for more input; 'Release' ends it. */
  type: 'Response' | 'Release';
  message: string;
}
