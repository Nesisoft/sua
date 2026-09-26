import { Linking, Platform } from 'react-native';
import {
  APP_STORE_IDENTITY,
  AUTH_APPS,
  appStoreUrl,
  playStoreUrl,
  type AppStoreIdentity,
  type AuthApp,
} from '@sua/shared';

/**
 * Who each Sua app is for, and how to reach it from another one.
 *
 * Sua ships one app per audience over a shared codebase, and until this existed
 * nothing inside either app said WHICH app you had opened — past the launcher
 * icon the two were identical, login screens included. That is what let a tutor
 * get all the way to a Parent-app sign-in before anything went wrong.
 *
 * The identities themselves live in `@sua/shared` because the public site's
 * download buttons are built from the same packages: a Play URL is just the
 * Android package, so a second copy here would eventually send someone to a 404.
 * What stays here is the React Native part — opening a scheme, picking the store
 * for the platform we are actually running on.
 */
export type AppIdentity = AppStoreIdentity;
export const APP_IDENTITY = APP_STORE_IDENTITY;

/** The other mobile apps a user might have meant. Never includes the console. */
export function otherMobileApps(app: AuthApp): AuthApp[] {
  return AUTH_APPS.filter((a) => a !== app && a !== 'admin');
}

/** Store page for an app, or null when we have no usable link on this platform. */
export function storeUrlFor(app: AuthApp): string | null {
  if (Platform.OS === 'android') return playStoreUrl(app);
  if (Platform.OS === 'ios') return appStoreUrl(app);
  return null;
}

/**
 * Send someone to another Sua app: straight in if it is installed, else its store
 * page. Resolves false when neither is possible (no store link on this platform
 * yet), so the caller can fall back to telling them what to search for.
 *
 * Deliberately does NOT use Linking.canOpenURL — on Android that needs the
 * scheme declared in the manifest's <queries>, and a false negative there would
 * skip an app the user actually has installed. Trying openURL and catching is
 * both simpler and more accurate.
 */
export async function openOtherApp(app: AuthApp): Promise<boolean> {
  try {
    await Linking.openURL(`${APP_IDENTITY[app].scheme}://`);
    return true;
  } catch {
    // not installed — fall through to the store
  }
  const store = storeUrlFor(app);
  if (!store) return false;
  try {
    await Linking.openURL(store);
    return true;
  } catch {
    return false;
  }
}
