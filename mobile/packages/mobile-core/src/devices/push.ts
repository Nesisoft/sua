import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { SuaApi } from '../api/client';

/**
 * Register this device's push token with the API (Phase 6 fan-out target).
 * Best-effort: returns false if permission is denied or a token can't be minted,
 * so the caller never blocks the UI on it.
 */
export async function registerForPush(api: SuaApi): Promise<boolean> {
  try {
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
