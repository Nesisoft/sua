import { notificationHref } from '../inbox/routes';
import { DEFAULT_TAP_ACTION, tapFromResponse, tapIsFor } from './push-tap';

const S = '3f2b8c1e-5d4a-4e6b-9c7d-0a1b2c3d4e5f';
const C = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b';

/**
 * The shape expo-notifications 57 builds on Android for a tap on a tray
 * notification (NotificationSerializer.toResponseBundleFromExtras): the intent
 * extras become `content.data` (our keys beside FCM's own), FCM's message id
 * becomes the request identifier, and the action is the default one.
 */
function trayTap(data: Record<string, unknown>, actionIdentifier = DEFAULT_TAP_ACTION) {
  return {
    actionIdentifier,
    notification: {
      date: 1_790_000_000_000,
      request: {
        identifier: '0:1790000000000000%abc123',
        content: { title: null, body: null, data },
        trigger: { type: 'push', channelId: null },
      },
    },
  };
}

const REMINDER = {
  template: 'session_reminder',
  notificationId: 'n1',
  recipientId: 'u1',
  sessionId: S,
  contractId: C,
  mode: 'in_person',
  'google.message_id': '0:1790000000000000%abc123',
  from: '1234567890',
  collapse_key: 'com.nesisoftinc.suaparent',
};

describe('tapFromResponse', () => {
  it('reads a tray tap into something the app can route', () => {
    const tap = tapFromResponse(trayTap(REMINDER));
    expect(tap).toMatchObject({ key: 'n1', template: 'session_reminder', notificationId: 'n1', recipientId: 'u1' });
    expect(tap?.payload).toMatchObject({ sessionId: S, contractId: C, mode: 'in_person' });
    // The routing fields are lifted out, not left for a route to misread.
    expect(tap?.payload).not.toHaveProperty('template');
    expect(tap?.payload).not.toHaveProperty('notificationId');
    expect(tap?.payload).not.toHaveProperty('recipientId');
  });

  it('opens the lesson a reminder is about, in either app', () => {
    const tap = tapFromResponse(trayTap(REMINDER))!;
    expect(notificationHref('parent', tap.template, tap.payload)).toBe(`/session/${S}`);
    expect(notificationHref('teacher', tap.template, tap.payload)).toBe(`/session/${S}`);
  });

  it('ignores an action button, which is not a tap on the notification', () => {
    expect(tapFromResponse(trayTap(REMINDER, 'mark-done'))).toBeNull();
  });

  it('ignores a notification Sua did not send', () => {
    const { template: _drop, ...noTemplate } = REMINDER;
    expect(tapFromResponse(trayTap(noTemplate))).toBeNull();
    expect(tapFromResponse(trayTap({ ...REMINDER, template: '' }))).toBeNull();
  });

  it.each([null, undefined, 'tap', 42, [], {}, { actionIdentifier: DEFAULT_TAP_ACTION }])(
    'never throws on a shape it does not recognise (%p)',
    (junk) => {
      expect(tapFromResponse(junk)).toBeNull();
    },
  );

  it('keys a tap on its notification row, falling back to the FCM message id', () => {
    const { notificationId: _drop, ...noRow } = REMINDER;
    expect(tapFromResponse(trayTap(noRow))?.key).toBe('0:1790000000000000%abc123');
    const bare = trayTap(noRow);
    (bare.notification.request as { identifier?: string }).identifier = undefined;
    expect(tapFromResponse(bare)).toBeNull();
  });
});

describe('tapIsFor', () => {
  const tap = tapFromResponse(trayTap(REMINDER))!;

  it('routes a tap for whoever is signed in', () => {
    expect(tapIsFor(tap, 'u1')).toBe(true);
  });

  it('does not route someone else’s notification on a shared phone', () => {
    expect(tapIsFor(tap, 'u2')).toBe(false);
  });

  it('lets through a tap from a server too old to say who it was for', () => {
    const { recipientId: _drop, ...old } = REMINDER;
    expect(tapIsFor(tapFromResponse(trayTap(old))!, 'u2')).toBe(true);
  });
});
