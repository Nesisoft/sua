/**
 * Renders a queued notification (template + payload) into the human-readable
 * title/body used for push and SMS. In-app clients can render their own copy
 * from the template + payload; this is the fallback text for external channels.
 */
export interface RenderedNotification {
  title: string;
  body: string;
}

const TEMPLATES: Record<string, RenderedNotification> = {
  session_reminder: { title: 'Session reminder', body: 'You have a Sua session coming up soon.' },
  teacher_late: { title: 'Teacher running late', body: 'Your teacher has not checked in yet.' },
  teacher_no_show: { title: 'Teacher no-show', body: 'Your teacher did not check in. You can cancel for free.' },
  session_no_access: { title: 'Session could not start', body: 'The teacher arrived but could not access the session.' },
  session_log_submitted: { title: 'Session log ready', body: 'Your teacher submitted the session log.' },
  ward_opened_session: { title: 'Session opened', body: 'Your ward opened a session.' },
  review_received: { title: 'New review', body: 'You received a new review.' },
  dispute_opened: { title: 'Dispute opened', body: 'A dispute was opened on one of your sessions.' },
  dispute_withdrawn: { title: 'Dispute withdrawn', body: 'A dispute was withdrawn.' },
  dispute_resolved: { title: 'Dispute resolved', body: 'A dispute on your session has been resolved.' },
  account_suspended: { title: 'Account suspended', body: 'Your Sua account has been suspended pending review.' },
  // Deliberately neutral: an allegation is not a finding, and a family must not
  // be told anything that would identify a concern or prejudge a review.
  sessions_paused_safeguarding: {
    title: 'Sessions paused',
    body: 'Your upcoming Sua sessions are paused while we complete a review. You will not be charged for paused sessions and your funds stay protected. We will be in touch.',
  },
  contract_ended_safeguarding: {
    title: 'Tutoring ended',
    body: 'Your Sua tutoring arrangement has ended. Any money held for lessons not delivered is being refunded. Open Sua and tap Help to reach us if you have questions.',
  },
  ops_welfare_report: {
    title: 'Welfare concern reported',
    body: 'A tutor has reported a child-welfare concern. Review it today in the Sua admin console.',
  },
  // To the person who RAISED a welfare concern. Deliberately says nothing about
  // the outcome or the child: a push body is read off a lock screen, sometimes in
  // the very household the concern is about. It confirms a human looked, which is
  // the whole reason this exists.
  welfare_report_resolved: {
    title: 'Sua safeguarding',
    body: 'The report you sent us has been reviewed. Thank you for raising it.',
  },
  escrow_funding_due: {
    title: 'Payment due for next month',
    body: 'Your next month of Sua lessons is due. Fund it in the app to keep your child’s sessions running without interruption.',
  },
  escrow_overdue: {
    title: 'Payment overdue',
    body: 'Your Sua lessons are continuing, but this month has not been paid for yet. Please fund it in the app soon so your child’s sessions are not paused.',
  },
  sessions_paused_unpaid: {
    title: 'Sessions paused — payment needed',
    body: 'Your child’s Sua sessions are paused until this month is paid for. Fund the month in the app and they resume straight away.',
  },
  payment_received: {
    title: 'Payment received',
    body: 'Thank you — Sua has received your payment. Your money is held safely and released to your tutor only after each lesson is delivered.',
  },
  session_earned: {
    title: 'Lesson paid',
    body: 'A lesson has been confirmed and your share has been added to your Sua wallet.',
  },
  payout_paid: {
    title: 'Withdrawal sent',
    body: 'Your Sua withdrawal has been sent to your mobile money. It can take a few minutes to arrive.',
  },
  payout_failed: {
    title: 'Withdrawal failed',
    body: 'Your Sua withdrawal could not be completed. Check the mobile money number on your profile — your balance is safe and you can try again.',
  },
  refund_owed: {
    title: 'A refund is on its way',
    body: 'Sua owes you a refund and our team is sending it to your mobile money. You do not need to do anything — open the app to see the amount.',
  },
  refund_paid: {
    title: 'Refund sent',
    body: 'Your Sua refund has been sent to your mobile money. It can take a few minutes to arrive.',
  },
  booking_matched: {
    title: 'You have been matched',
    body: 'A Sua tutoring arrangement has been confirmed. Open the app to see the schedule and who you will be working with.',
  },
  booking_rejected: {
    title: 'We could not match you',
    body: 'Sua could not find a suitable tutor for your booking. Your booking fee has been credited to your account for your next booking.',
  },
  verification_approved: {
    title: 'You are verified',
    body: 'Your Sua tutor profile has been approved. Set your availability and rates so families can find and book you.',
  },
  verification_reopened: {
    title: 'Your application is being reviewed again',
    body: 'An admin has reopened your verification. You do not need to re-apply — we will be in touch with the outcome.',
  },
  verification_rejected: {
    title: 'Verification not approved',
    body: 'Your Sua tutor application was not approved. Open the app to see why and when you can apply again.',
  },
  verification_more_info: {
    title: 'More information needed',
    body: 'Sua needs more information to finish verifying you. Open the app to see what is missing.',
  },
  sessions_resumed: {
    title: 'Sessions resumed',
    body: 'Good news — your Sua sessions have resumed and will continue as scheduled.',
  },
  account_reinstated: { title: 'Account reinstated', body: 'Your Sua account has been reinstated.' },
  account_safeguarding_action: { title: 'Account update', body: 'There has been a safeguarding decision on your account.' },
  safeguarding_complaint_threshold: { title: 'Safeguarding alert', body: 'A teacher reached the complaint threshold.' },
  safeguarding_welfare_escalation: { title: 'Welfare escalation', body: 'A welfare/safety report needs senior review.' },
  message_received: { title: 'New message', body: 'You have a new message on Sua.' },
  progress_summary_ready: { title: 'Progress summary', body: 'This month’s progress summary is ready.' },
  amendment_proposed: { title: 'Contract change proposed', body: 'The other party proposed a change to your contract.' },
  amendment_responded: { title: 'Contract change update', body: 'Your proposed contract change was reviewed.' },
  contract_cancelled: { title: 'Contract cancelled', body: 'A tutoring contract has been cancelled.' },
  session_cancelled: { title: 'Session cancelled', body: 'A scheduled session has been cancelled.' },
  session_resolved_no_log: {
    title: 'A lesson has been reviewed by Sua',
    body: 'A lesson with no write-up has been confirmed as taught. If it did not go ahead, tell us now.',
  },
  ward_joined_session: { title: 'Student joined', body: 'Your ward joined the virtual session.' },
  // Without this the tutor has nowhere to go, so it is critical (SMS fallback).
  lesson_location_needed: {
    title: 'Add your lesson location',
    body: 'Your tutor needs to know where to come for your in-person lessons.',
  },
  // Transparency, not an alarm: the parent agreed to in-person lessons, so the
  // disclosure is expected — but it is never made silently.
  contact_shared: {
    title: 'Your tutor can now find you',
    body: 'Your lesson location and phone number are now visible to your assigned tutor.',
  },
  ops_stuck_session: { title: 'Stuck session', body: 'A session has been open well past its end time.' },
  ops_settlement_stuck: {
    title: 'A session cannot be paid out',
    body: 'Settlement has given up on a session after repeated failures. The tutor has not been paid and the escrow behind it is still held.',
  },
  ops_refund_backlog: {
    title: 'Refunds are waiting to be sent',
    body: 'Money owed back to families has not gone out. Open the refunds queue — sending it is a manual mobile-money transfer, so nothing happens until someone does it.',
  },
};

const FALLBACK: RenderedNotification = { title: 'Sua', body: 'You have a new notification.' };

export function renderNotification(
  template: string,
  _payload: Record<string, unknown> = {},
): RenderedNotification {
  return TEMPLATES[template] ?? FALLBACK;
}
