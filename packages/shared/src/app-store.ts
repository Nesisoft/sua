import { AUTH_APPS, type AuthApp } from './auth';

/**
 * Who each Sua app is for, and where to find it in a store.
 *
 * Shared because three places need the same answer and must never disagree:
 * the apps themselves (sending someone to the OTHER app when they opened the
 * wrong one), the public site (its download buttons), and the store-submission
 * runbook. A Play URL is just the Android package — so a package that changes in
 * one place and not another sends real people to a 404.
 */
export interface AppStoreIdentity {
  /** Store / launcher name. */
  name: string;
  /** Who it is for, shown under the logo on the auth screens. */
  audience: string;
  /** Deep-link scheme, for hopping straight over if the app is installed. */
  scheme: string;
  /** Empty for the console, which has no mobile app. */
  androidPackage: string;
  /**
   * The iOS bundle id. Also the APNs topic the server sends this app's pushes
   * to, so it must match the app.json; `store-config.test.mjs` checks that.
   * Empty for the console.
   */
  iosBundleId: string;
  /**
   * Whether the Play listing actually exists yet.
   *
   * A Play URL is derivable from the package name whether or not anything has
   * been published, so without this flag every "Get it on Google Play" link is a
   * 404 until launch day — on the site, and in the app's own wrong-app recovery.
   * Flip it (and fill `iosAppId`) at first submission; the store-submission
   * runbook says so.
   */
  playListed: boolean;
  /**
   * Numeric App Store id — null until the app has been submitted once.
   *
   * Apple assigns it at first submission, and there is no way to derive it from
   * the bundle id. Guessing one would send people to a dead page, so every
   * caller must handle null rather than build a link that cannot work.
   */
  iosAppId: string | null;
}

export const APP_STORE_IDENTITY: Record<AuthApp, AppStoreIdentity> = {
  parent: {
    name: 'Sua Parent',
    audience: 'for families',
    scheme: 'suaparent',
    androidPackage: 'com.nesisoftinc.suaparent',
    iosBundleId: 'com.nesisoftinc.suaparent',
    playListed: false,
    iosAppId: null,
  },
  teacher: {
    name: 'Sua Tutor',
    audience: 'for tutors',
    scheme: 'suatutor',
    androidPackage: 'com.nesisoftinc.suatutor',
    iosBundleId: 'com.nesisoftinc.suatutor',
    playListed: false,
    iosAppId: null,
  },
  admin: {
    name: 'Sua Operations',
    audience: 'for staff',
    scheme: 'suaadmin',
    androidPackage: '',
    iosBundleId: '',
    playListed: false,
    iosAppId: null,
  },
};

/** The mobile apps, in the order they should be offered. Never the console. */
export const MOBILE_APPS: AuthApp[] = AUTH_APPS.filter((a) => a !== 'admin');

/**
 * Google Play listing, or null when there isn't one to send anyone to.
 *
 * Deliberately gated on `playListed` and not merely on the package existing:
 * the URL is derivable from the package name from day one, so returning it
 * before the app is published hands out a 404 — which is exactly what the app's
 * wrong-app recovery was doing. Null lets every caller fall back to telling
 * someone what to search for.
 */
export function playStoreUrl(app: AuthApp): string | null {
  const id = APP_STORE_IDENTITY[app];
  return id.playListed && id.androidPackage
    ? `https://play.google.com/store/apps/details?id=${id.androidPackage}`
    : null;
}

/**
 * App Store listing, or null until the app has been submitted once.
 *
 * Returning null rather than a guessed URL is the point: an App Store link needs
 * the numeric id Apple assigns, and a fabricated one is a dead page on the one
 * screen where someone is trying to get the app.
 */
export function appStoreUrl(app: AuthApp): string | null {
  const id = APP_STORE_IDENTITY[app].iosAppId;
  return id ? `https://apps.apple.com/app/id${id}` : null;
}
