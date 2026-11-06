import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import type { SuaApi } from '../api/client';
import { useApi, useAuth } from '../provider';
import { qk } from '../query/keys';
import { tapFromResponse, tapIsFor, type PushTap } from './push-tap';

/**
 * Register this device's push token with the API (Phase 6 fan-out target).
 *
 * Best-effort: returns false (never throws) if push is unavailable, denied, or a
 * token can't be minted, so the caller never blocks the UI on it.
 *
 * `expo-notifications` is imported **lazily** and only outside Expo Go: remote
 * push was removed from Expo Go in SDK 53 (use a development build for push), and
 * a static top-level `import` there throws at module-eval — which cascades through
 * expo-router's eager route loading and takes down every screen. Deferring the
 * import to call-time keeps the module graph clean; the Expo Go guard keeps it
 * silent there.
 */
export async function registerForPush(api: SuaApi): Promise<boolean> {
  // Expo Go (storeClient) has had no remote-push native module since SDK 53.
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return false;
  }
  try {
    const Notifications = await import('expo-notifications');
    const { status: existing } = await Notifications.getPermissionsAsync();
    let status = existing;
    if (status !== 'granted') {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== 'granted') return false;

    const token = (await Notifications.getDevicePushTokenAsync()).data;
    if (!token) return false;

    await api.registerDevice({
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      pushToken: String(token),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Taps already acted on. Module-level, not a ref, so a remount (sign out and in,
 * the re-consent gate closing and opening) cannot route the same tap twice.
 */
const handledTaps = new Set<string>();

/**
 * Open what a push notification is about when the user taps it.
 *
 * Covers both ways a tap arrives: the one that LAUNCHED the app is read with
 * `getLastNotificationResponse` on mount, and later ones come through the
 * listener. The same tap can arrive both ways, hence `handledTaps`.
 *
 * Mount it where the user is signed in AND a navigator is mounted (each app's
 * authenticated tab layout). The root layout is neither: it also renders the
 * sign-in screens, and the re-consent gate replaces its navigator outright. A tap
 * that launched the app therefore waits on the native side until the user gets
 * this far, then opens.
 *
 * The tap marks its notification read, as opening it from the inbox does, so the
 * unread badge does not keep counting something the user has already seen.
 *
 * Same guards as `registerForPush`: nothing on web, nothing in Expo Go (remote
 * push is gone there and the module throws on import), and the import is lazy.
 */
export function usePushTaps(onOpen: (tap: PushTap) => void): void {
  const api = useApi();
  const qc = useQueryClient();
  const userId = useAuth((s) => s.session?.userId ?? null);
  // The latest callback and user, read at tap time, without resubscribing.
  const latest = useRef({ onOpen, userId });
  latest.current = { onOpen, userId };

  useEffect(() => {
    if (Platform.OS === 'web' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return;
    let active = true;
    let subscription: { remove(): void } | undefined;

    void import('expo-notifications')
      .then((Notifications) => {
        if (!active) return;
        const handle = (response: unknown) => {
          try {
            const tap = tapFromResponse(response);
            if (!tap || handledTaps.has(tap.key)) return;
            handledTaps.add(tap.key);
            Notifications.clearLastNotificationResponse();
            if (!tapIsFor(tap, latest.current.userId)) return;
            if (tap.notificationId) {
              void api
                .markNotificationRead(tap.notificationId)
                .catch(() => {})
                .then(() => qc.invalidateQueries({ queryKey: qk.notifications }));
            }
            latest.current.onOpen(tap);
          } catch {
            // A tap that cannot be read leaves the app where it opened. It must
            // never crash the screen the user was trying to reach.
          }
        };
        handle(Notifications.getLastNotificationResponse());
        subscription = Notifications.addNotificationResponseReceivedListener(handle);
      })
      .catch(() => {});

    return () => {
      active = false;
      subscription?.remove();
    };
  }, [api, qc]);
}
