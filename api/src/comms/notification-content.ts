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
  ward_joined_session: { title: 'Student joined', body: 'Your ward joined the virtual session.' },
  ops_stuck_session: { title: 'Stuck session', body: 'A session has been open well past its end time.' },
};

const FALLBACK: RenderedNotification = { title: 'Sua', body: 'You have a new notification.' };

export function renderNotification(
  template: string,
  _payload: Record<string, unknown> = {},
): RenderedNotification {
  return TEMPLATES[template] ?? FALLBACK;
}
