import type { AuthApp } from '@sua/shared';

/** The two mobile apps. The admin console has no notification inbox. */
export type InboxApp = Extract<AuthApp, 'parent' | 'teacher'>;

/**
 * The inbox's Alerts tab. Where a tapped push lands when its template has no
 * better screen, so the tap still shows the alert rather than doing nothing.
 */
export const ALERTS_HREF = '/(tabs)/inbox?tab=alerts';

/**
 * Sua ids are UUIDs, and only ids go into a route here. On the push path the
 * value comes off an Android intent, which is not proof it came from Sua's
 * server, so anything that is not id-shaped (a `../`, a `?query`) is treated as
 * absent rather than pasted into a path.
 */
const ID = /^[0-9a-f-]{8,64}$/i;

function id(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === 'string' && ID.test(value) ? value : undefined;
}

/**
 * Where a notification opens, for the inbox row AND a tapped push.
 *
 * One table so the two cannot drift: a reminder tapped in the tray must open
 * the same lesson the same reminder opens from the inbox. Each app keeps its own
 * order, because the order is the decision. A template that carries both ids
 * goes to whichever rule comes first, and the two apps genuinely differ.
 *
 * `null` means "nothing better than the inbox". The inbox stays put; a push tap
 * falls back to the Alerts tab.
 */
export function notificationHref(app: InboxApp, template: string, payload: unknown): string | null {
  const p = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const sessionId = id(p, 'sessionId');
  const contractId = id(p, 'contractId');
  return app === 'teacher'
    ? teacherHref(template, sessionId, contractId)
    : parentHref(template, sessionId, contractId, id(p, 'teacherId'));
}

function teacherHref(template: string, sessionId?: string, contractId?: string): string | null {
  if (template === 'welfare_report_resolved') return '/welfare-reports';
  if (template === 'message_received' && contractId) return `/chat/${contractId}`;
  // A review about them arrived, or Sua decided on one they reported.
  if (template === 'review_received' || template === 'review_report_decided') return '/reviews';
  if (template === 'progress_summary_ready') return '/progress';
  if (template.startsWith('dispute_')) return '/disputes';
  if (
    (template === 'amendment_proposed' ||
      template === 'contract_cancelled' ||
      template === 'contract_stopping' ||
      template === 'contract_stop_withdrawn') &&
    contractId
  )
    return `/amendments/${contractId}`;
  if (sessionId) return `/session/${sessionId}`;
  if (template === 'contract_ended' || template === 'contract_ended_unpaid') return '/sessions';
  // The room is on every online lesson; the lesson list is where to find it.
  if (template === 'lesson_room_ready' || template === 'lesson_room_changed') return '/sessions';
  // Money and timetable alerts carry a contractId, not a session, so send the
  // tutor where they can actually see the effect.
  if (template.startsWith('payout_') || template === 'session_earned') return '/wallet';
  if (template === 'sessions_paused_unpaid' || template === 'sessions_resumed') return '/sessions';
  // A verification decision is the tutor's livelihood. The reviewer's note lives
  // on the onboarding/status screen, so send them where they can read what is
  // actually being asked of them.
  if (template.startsWith('verification_')) return '/(onboarding)';
  if (template.startsWith('child_safety_')) return '/child-safety';
  return null;
}

const PARENT_WALLET_TEMPLATES = new Set([
  'sessions_paused_safeguarding',
  'contract_ended_safeguarding',
  'sessions_paused_unpaid',
  'escrow_funding_due',
  'escrow_overdue',
  'contract_ended',
  'contract_ended_unpaid',
]);

function parentHref(
  template: string,
  sessionId?: string,
  contractId?: string,
  teacherId?: string,
): string | null {
  if (template === 'welfare_report_resolved') return '/welfare-reports';
  // A review they wrote was taken down or put back, or Sua decided on one they
  // reported: the tutor's profile is where reviews show.
  if (
    (template === 'review_removed' || template === 'review_restored' || template === 'review_report_decided') &&
    teacherId
  )
    return `/teacher/${teacherId}`;
  if (template === 'message_received' && contractId) return `/chat/${contractId}`;
  if (template === 'progress_summary_ready') return '/progress';
  if (template.startsWith('dispute_')) return '/disputes';
  if (template.startsWith('refund_')) return '/refunds';
  if (template === 'sessions_resumed') return '/sessions';
  // The room is on every online lesson; the lesson list is where to find it.
  if (template === 'lesson_room_ready' || template === 'lesson_room_changed') return '/sessions';
  // Home carries the card with the Pay button for that month.
  if (template === 'escrow_balance_due') return '/';
  // A lesson called off for not being paid for: the next one goes ahead once
  // it is, and Home is where the Pay button is.
  if (template === 'lesson_called_off_unpaid') return '/';
  // Paused or ended arrangements: the Wallet list marks them and opens the one
  // screen carrying the actions (pay the month, or end it and be refunded).
  if (PARENT_WALLET_TEMPLATES.has(template)) return '/wallet';
  if (
    (template === 'amendment_proposed' ||
      template === 'contract_cancelled' ||
      template === 'contract_stopping' ||
      template === 'contract_stop_withdrawn') &&
    contractId
  )
    return `/amendments/${contractId}`;
  // The pin is a CONTRACT fact, so the session screen is not where this gets
  // fixed. Send them to the picker.
  if (template === 'lesson_location_needed' && contractId) return `/lesson-location/${contractId}`;
  if (sessionId) return `/session/${sessionId}`;
  // amendment_responded carries no contractId, so it stays in the inbox.
  return null;
}
