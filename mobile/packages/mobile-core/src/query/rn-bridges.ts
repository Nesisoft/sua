import { AppState, Platform } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { focusManager, onlineManager } from '@tanstack/react-query';

let installed = false;

/**
 * Bridge React Native's runtime into TanStack Query.
 *
 * RN has no browser `focus`/`online` events, so `refetchOnWindowFocus` and
 * `refetchOnReconnect` are inert until we feed the managers ourselves: focus
 * comes from AppState (app foreground), connectivity from NetInfo. This is what
 * makes the whole app re-sync when the user returns to it or regains signal —
 * important on intermittent mobile networks.
 *
 * Idempotent (safe to call on every mount). On web we return early so
 * TanStack's built-in browser listeners keep working.
 */
export function installRnQueryBridges(): void {
  if (installed || Platform.OS === 'web') return;
  installed = true;

  // App foreground → "focused" (drives refetchOnWindowFocus for stale queries).
  focusManager.setEventListener((handleFocus) => {
    const sub = AppState.addEventListener('change', (state) => handleFocus(state === 'active'));
    return () => sub.remove();
  });

  // Connectivity regained → "online" (drives refetchOnReconnect + resumes paused work).
  onlineManager.setEventListener((setOnline) => {
    const unsubscribe = NetInfo.addEventListener((state) =>
      setOnline(Boolean(state.isConnected && (state.isInternetReachable ?? true))),
    );
    return unsubscribe;
  });
}
