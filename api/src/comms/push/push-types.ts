import type { AuthApp } from '@sua/shared';

/**
 * The push gateway contract, kept apart from the senders so the FCM file, the
 * APNs file and the router can all import it without importing each other.
 */
export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushResult {
  providerRef?: string;
}

/** The two mobile apps. Staff have no mobile app, so they never have a target. */
export type PushApp = Exclude<AuthApp, 'admin'>;

/** Where a push goes: the token, the platform that issued it, and which app it belongs to. */
export interface PushTarget {
  token: string;
  /** `user_devices.platform`. */
  platform: string;
  /** Decides the APNs topic (the app's bundle id). */
  app: PushApp;
}

export interface PushSender {
  readonly name: string;
  /**
   * The `user_devices.platform` values this sender can actually deliver to.
   *
   * Load-bearing: the dispatcher picks ONE device per notification, so without
   * this it would hand an iPhone's APNs token to FCM, and a user who adds an
   * iPhone would stop receiving push on the Android phone they use every day.
   */
  readonly platforms: readonly string[];
  /**
   * Send a push. Throws on failure, and throws {@link PushTokenRevoked} when
   * the gateway says this token will never work again.
   */
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');

/**
 * The gateway says this token is finished: the app was uninstalled, or the
 * token expired. The dispatcher forgets the device and tries the user's next
 * one.
 *
 * Thrown ONLY for reasons specific to the token. A bad configuration (wrong
 * topic, bad key) or a gateway outage must never be reported this way, or one
 * misconfiguration would delete every user's registration.
 */
export class PushTokenRevoked extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'PushTokenRevoked';
  }
}
