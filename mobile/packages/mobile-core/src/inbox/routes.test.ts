import { NOTIFICATION_TEMPLATES } from '@sua/shared';
import { ALERTS_HREF, notificationHref } from './routes';

const S = '3f2b8c1e-5d4a-4e6b-9c7d-0a1b2c3d4e5f';
const C = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b';

describe('notificationHref', () => {
  it.each(['parent', 'teacher'] as const)('opens the lesson from a reminder (%s)', (app) => {
    expect(notificationHref(app, 'session_reminder', { sessionId: S, contractId: C })).toBe(`/session/${S}`);
  });

  it('reads a push payload the same as a stored one', () => {
    // A tapped push carries every value as a string, plus FCM's own keys.
    const push = { template: 'session_reminder', notificationId: 'n1', sessionId: S, 'google.message_id': 'g1' };
    expect(notificationHref('parent', 'session_reminder', push)).toBe(`/session/${S}`);
  });

  it('keeps each app’s own decisions', () => {
    expect(notificationHref('parent', 'lesson_location_needed', { sessionId: S, contractId: C })).toBe(
      `/lesson-location/${C}`,
    );
    expect(notificationHref('teacher', 'meeting_link_missing', { sessionId: S, contractId: C })).toBe(`/session/${S}`);
    expect(notificationHref('teacher', 'verification_more_info', {})).toBe('/(onboarding)');
    expect(notificationHref('teacher', 'review_received', {})).toBe('/reviews');
    expect(notificationHref('parent', 'refund_owed', {})).toBe('/refunds');
    expect(notificationHref('parent', 'escrow_overdue', { contractId: C })).toBe('/wallet');
    expect(notificationHref('teacher', 'payout_failed', {})).toBe('/wallet');
  });

  it('opens where reviews show after Sua decides on one', () => {
    const T = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
    expect(notificationHref('teacher', 'review_report_decided', { teacherId: T })).toBe('/reviews');
    for (const t of ['review_removed', 'review_restored', 'review_report_decided']) {
      expect(notificationHref('parent', t, { teacherId: T })).toBe(`/teacher/${T}`);
      // No usable tutor id: stay in the inbox rather than guess.
      expect(notificationHref('parent', t, { teacherId: '../wallet' })).toBeNull();
    }
  });

  it('follows each app’s order when a template carries both ids', () => {
    expect(notificationHref('parent', 'amendment_proposed', { sessionId: S, contractId: C })).toBe(`/amendments/${C}`);
    // The session rule comes before the wallet rule for a tutor.
    expect(notificationHref('teacher', 'session_earned', { sessionId: S })).toBe(`/session/${S}`);
    expect(notificationHref('teacher', 'session_earned', {})).toBe('/wallet');
    // A message with no contract falls through to its lesson.
    expect(notificationHref('parent', 'message_received', { sessionId: S })).toBe(`/session/${S}`);
  });

  it('has nothing better than the inbox for some alerts', () => {
    expect(notificationHref('parent', 'amendment_responded', {})).toBeNull();
    expect(notificationHref('parent', 'no_such_template', { contractId: C })).toBeNull();
    expect(notificationHref('teacher', 'session_reminder', null)).toBeNull();
  });

  it.each(['../wallet', `${S}?tab=x`, `${S}/../../x`, '', 42, { id: S }])(
    'never pastes a value that is not an id into a path (%p)',
    (bad) => {
      expect(notificationHref('parent', 'session_reminder', { sessionId: bad })).toBeNull();
      expect(notificationHref('teacher', 'message_received', { contractId: bad })).toBeNull();
    },
  );

  it('produces a usable path or nothing for every template the server can send', () => {
    for (const app of ['parent', 'teacher'] as const) {
      for (const template of NOTIFICATION_TEMPLATES) {
        const href = notificationHref(app, template, { sessionId: S, contractId: C });
        if (href === null) continue;
        expect(href.startsWith('/')).toBe(true);
        expect(href).not.toMatch(/undefined|null/);
      }
    }
  });

  it('falls back to the Alerts tab, which is a real inbox route', () => {
    expect(ALERTS_HREF).toBe('/(tabs)/inbox?tab=alerts');
  });
});
