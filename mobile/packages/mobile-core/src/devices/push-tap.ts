/**
 * Reading a tapped push notification. Pure (no React Native imports) so the
 * node test environment can pin it: the response crosses a native boundary, and
 * its shape is the one thing here that can quietly be wrong.
 *
 * What arrives, on Android (expo-notifications 57, read from its source): a tap
 * on a tray notification becomes a response whose `notification.request.content.data`
 * is the FCM `data` block, every value a string, beside FCM's own keys, and whose
 * `request.identifier` is FCM's message id. The server builds that block in
 * `pushData` (api/src/comms/notifications.service.ts): the template, the
 * notification row's id, the recipient's user id and the row's payload.
 */

/** A tap on the notification itself, as opposed to an action button. */
export const DEFAULT_TAP_ACTION = 'expo.modules.notifications.actions.DEFAULT';

export interface PushTap {
  /** Acted on at most once, however many ways the same tap arrives. */
  key: string;
  template: string;
  /** The notification row, so the tap can mark it read. */
  notificationId: string | null;
  /** Who it was sent to. Null from a server that predates the field. */
  recipientId: string | null;
  /** Everything else the server sent, sessionId and contractId among it. */
  payload: Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The tap this response describes, or null when it is not one of ours to act
 * on: an action button, a dismissal, or a notification Sua did not send.
 */
export function tapFromResponse(response: unknown): PushTap | null {
  const r = record(response);
  if (!r || r.actionIdentifier !== DEFAULT_TAP_ACTION) return null;
  const request = record(record(r.notification)?.request);
  const data = record(record(request?.content)?.data);
  if (!data) return null;

  const template = text(data.template);
  if (!template) return null;
  const notificationId = text(data.notificationId);
  // The row id is the stable key: it is the same however the tap is delivered.
  // FCM's message id is the fallback for a push that somehow lacks it.
  const key = notificationId ?? text(request?.identifier);
  if (!key) return null;

  const payload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (k !== 'template' && k !== 'notificationId' && k !== 'recipientId') payload[k] = v;
  }
  return { key, template, notificationId, recipientId: text(data.recipientId), payload };
}

/**
 * Whether a tap may be acted on by whoever is signed in. A phone stays
 * registered for an account's pushes after that account signs out, so a
 * notification on this screen can belong to someone else entirely, and routing
 * into their lesson would only end on an error page. A tap from a server too old
 * to say who it was for is let through, which is how every tap worked before.
 */
export function tapIsFor(tap: PushTap, userId: string | null): boolean {
  return tap.recipientId === null || tap.recipientId === userId;
}
