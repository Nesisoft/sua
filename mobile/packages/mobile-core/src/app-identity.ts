import { Linking, Platform } from 'react-native';
import { AUTH_APPS, type AuthApp } from '@sua/shared';

/**
 * Who each Sua app is for, and how to reach it from another one.
 *
 * Sua ships one app per audience over a shared codebase, and until this existed
 * nothing inside either app said WHICH app you had opened — past the launcher
 * icon the two were identical, login screens included. That is what let a tutor
 * get all the way to a Parent-app sign-in before anything went wrong.
 *
 * `iosAppId` is null until the apps are published: an App Store link needs the
 * numeric id Apple assigns at first submission, and guessing one would send
 * people to a dead page. Until then iOS falls back to a search hint.
 */
export interface AppIdentity {
  /** Store / launcher name. */
  name: string;
  /** Who it is for, shown under the logo on the auth screens. */
  audience: string;
  /** Deep-link scheme, for hopping straight over if the app is installed. */
  scheme: string;
  androidPackage: string;
  /** Numeric App Store id — null until the app has been submitted once. */
  iosAppId: string | null;
}

export const APP_IDENTITY: Record<AuthApp, AppIdentity> = {
  parent: {
    name: 'Sua Parent',
    audience: 'for families',
    scheme: 'suaparent',
    androidPackage: 'com.nesisoftinc.suaparent',
    iosAppId: null,
  },
  teacher: {
    name: 'Sua Tutor',
    audience: 'for tutors',
    scheme: 'suatutor',
    // Unchanged on purpose: the store name is now "Sua Tutor", but an Android
    // package is permanent once a Play listing reserves it, and it is never
    // shown to users.
    androidPackage: 'com.nesisoftinc.suateacher',
    iosAppId: null,
  },
  admin: {
    name: 'Sua Operations',
    audience: 'for staff',
    scheme: 'suaadmin',
    androidPackage: '',
    iosAppId: null,
  },
};

/** The other mobile apps a user might have meant. Never includes the console. */
export function otherMobileApps(app: AuthApp): AuthApp[] {
  return AUTH_APPS.filter((a) => a !== app && a !== 'admin');
}

/** Store page for an app, or null when we have no usable link on this platform. */
export function storeUrlFor(app: AuthApp): string | null {
  const id = APP_IDENTITY[app];
  if (Platform.OS === 'android') {
    return id.androidPackage
      ? `https://play.google.com/store/apps/details?id=${id.androidPackage}`
      : null;
  }
  if (Platform.OS === 'ios') {
    return id.iosAppId ? `https://apps.apple.com/app/id${id.iosAppId}` : null;
  }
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
