import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import type { SuaApi } from '../api/client';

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
