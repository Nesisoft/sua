import type { ComponentProps } from 'react';
import type { IconTile } from '../ui';

export type IconName = ComponentProps<typeof IconTile>['icon'];

/** Notification template → human title + icon. Shared so both apps read alike. */
export const TEMPLATE: Record<string, { title: string; icon: IconName }> = {
  session_reminder: { title: 'Session reminder', icon: 'clock-outline' },
  meeting_link_missing: { title: 'Add your meeting link', icon: 'video-off-outline' },
  teacher_late: { title: 'Tutor running late', icon: 'clock-alert-outline' },
  teacher_no_show: { title: 'Tutor didn’t show', icon: 'account-alert-outline' },
  session_no_access: { title: 'Session couldn’t start', icon: 'home-alert-outline' },
  session_log_submitted: { title: 'Session logged', icon: 'note-check-outline' },
  session_cancelled: { title: 'Session cancelled', icon: 'close-circle-outline' },
  session_resolved_no_log: { title: 'A lesson was reviewed by Sua', icon: 'clipboard-check-outline' },
  ward_joined_session: { title: 'Child joined a session', icon: 'account-check-outline' },
  ward_opened_session: { title: 'Session opened', icon: 'play-circle-outline' },
  progress_summary_ready: { title: 'Monthly progress report ready', icon: 'file-chart-outline' },
  amendment_proposed: { title: 'Change request', icon: 'swap-horizontal' },
  amendment_responded: { title: 'Change request updated', icon: 'swap-horizontal' },
  contract_cancelled: { title: 'Contract cancelled', icon: 'file-remove-outline' },
  dispute_opened: { title: 'A dispute was opened', icon: 'scale-balance' },
  dispute_resolved: { title: 'Dispute resolved', icon: 'gavel' },
  dispute_withdrawn: { title: 'Dispute withdrawn', icon: 'gavel' },
  review_received: { title: 'New review', icon: 'star-outline' },
  message_received: { title: 'New message', icon: 'message-text-outline' },
  account_suspended: { title: 'Account update', icon: 'shield-alert-outline' },
  account_reinstated: { title: 'Account reinstated', icon: 'shield-check-outline' },
  account_safeguarding_action: { title: 'Account update', icon: 'shield-alert-outline' },
  // Money. Every one of these used to render as its raw template name.
  payment_received: { title: 'Payment received', icon: 'cash-check' },
  session_earned: { title: 'Lesson paid', icon: 'cash-plus' },
  payout_paid: { title: 'Withdrawal sent', icon: 'bank-transfer-out' },
  payout_failed: { title: 'Withdrawal failed', icon: 'bank-remove' },
  payout_cancelled: { title: 'Withdrawal cancelled', icon: 'bank-remove' },
  refund_owed: { title: 'A refund is on its way', icon: 'cash-refund' },
  refund_paid: { title: 'Refund sent', icon: 'cash-check' },
  escrow_funding_due: { title: 'Payment due for next month', icon: 'calendar-clock' },
  escrow_overdue: { title: 'Payment overdue', icon: 'alert-circle-outline' },
  escrow_balance_due: { title: 'An earlier month still has a balance', icon: 'cash-clock' },
  sessions_paused_unpaid: { title: 'Sessions paused — payment needed', icon: 'pause-circle-outline' },
  // Every lesson is paid for before it happens (decision 2026-11).
  lesson_called_off_unpaid: { title: 'Lesson called off — not paid for', icon: 'calendar-remove-outline' },
  contract_ended_unpaid: { title: 'Arrangement ended — not paid for', icon: 'file-remove-outline' },
  contract_ended: { title: 'Arrangement finished', icon: 'flag-checkered' },
  contract_stopping: { title: 'Arrangement stopping', icon: 'calendar-end' },
  contract_stop_withdrawn: { title: 'Arrangement carrying on', icon: 'calendar-check-outline' },
  // Bookings and verification.
  booking_matched: { title: 'You have been matched', icon: 'account-check-outline' },
  booking_rejected: { title: 'We couldn’t match you', icon: 'account-remove-outline' },
  verification_approved: { title: 'You are verified', icon: 'shield-check-outline' },
  verification_rejected: { title: 'Verification not approved', icon: 'shield-off-outline' },
  verification_more_info: { title: 'More information needed', icon: 'file-document-alert-outline' },
  verification_reopened: { title: 'Your application is being reviewed again', icon: 'shield-refresh-outline' },
  child_safety_resign_needed: { title: 'Please re-sign the Child Safety policy', icon: 'shield-account-outline' },
  child_safety_resign_overdue: { title: 'New families can’t find you yet', icon: 'shield-alert-outline' },
  // Safeguarding. Titles stay neutral — an allegation is not a finding.
  sessions_paused_safeguarding: { title: 'Sessions paused', icon: 'pause-circle-outline' },
  contract_ended_safeguarding: { title: 'Tutoring ended', icon: 'file-remove-outline' },
  sessions_resumed: { title: 'Sessions resumed', icon: 'play-circle-outline' },
  holiday_no_lessons: { title: 'No lesson — public holiday', icon: 'calendar-remove-outline' },
  holiday_lessons_restored: { title: 'Lesson back on the timetable', icon: 'calendar-check-outline' },
  safeguarding_complaint_threshold: { title: 'Safeguarding alert', icon: 'shield-alert-outline' },
  safeguarding_welfare_escalation: { title: 'Welfare escalation', icon: 'shield-alert-outline' },
  ops_welfare_report: { title: 'Welfare concern reported', icon: 'shield-alert-outline' },
  ops_safeguarding_overdue: { title: 'Safeguarding work is overdue', icon: 'clock-alert-outline' },
  welfare_report_resolved: { title: 'Your report has been reviewed', icon: 'shield-check-outline' },
  ops_teacher_photo_pending: { title: 'Tutor photo to review', icon: 'account-circle-outline' },
  photo_approved: { title: 'Your photo is live', icon: 'account-circle-outline' },
  photo_rejected: { title: 'Your photo needs changing', icon: 'account-circle-outline' },
  ops_stuck_session: { title: 'Stuck session', icon: 'alert-circle-outline' },
  ops_settlement_stuck: { title: 'Settlement stuck', icon: 'alert-circle-outline' },
  ops_refund_backlog: { title: 'Refunds need attention', icon: 'cash-refund' },
  ops_treasury_short: { title: 'Gateway balance is short', icon: 'cash-refund' },
  ops_payouts_failed: { title: 'Withdrawals need a human', icon: 'cash-refund' },
  ops_payouts_paused: { title: 'Tutor payouts switched off', icon: 'pause-circle-outline' },
  ops_payouts_resumed: { title: 'Tutor payouts back on', icon: 'play-circle-outline' },
  ops_payment_unmatched: { title: 'A payment could not be matched', icon: 'cash-refund' },
  // Lessons.
  lesson_location_needed: { title: 'Add your lesson location', icon: 'map-marker-alert-outline' },
  lesson_location_suggested: { title: 'Your tutor suggested a better spot', icon: 'map-marker-question-outline' },
  lesson_location_suggestion_approved: { title: 'Your correction was accepted', icon: 'map-marker-check-outline' },
  lesson_location_suggestion_rejected: { title: 'Your correction was not used', icon: 'map-marker-off-outline' },
  contact_shared: { title: 'Your tutor can now find you', icon: 'account-details-outline' },
};

export function templateMeta(t: string) {
  return TEMPLATE[t] ?? { title: t.replace(/_/g, ' '), icon: 'bell-outline' as IconName };
}
