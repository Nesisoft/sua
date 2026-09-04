import type { UserRole } from './enums';

/**
 * The three front ends that authenticate against `POST /auth/otp/verify`.
 *
 * Sua ships as SEPARATE apps per audience (Sua Parent, Sua Teacher, and the web
 * operations console), but they all share one phone-OTP endpoint. Without the
 * caller declaring which app it is, the server can only answer "does this phone
 * have an account?" — so a tutor's number successfully logs in to the Parent app
 * and vice versa, landing the user in a UI that 403s on every call.
 */
export const AUTH_APPS = ['parent', 'teacher', 'admin'] as const;
export type AuthApp = (typeof AUTH_APPS)[number];

/**
 * Which `users.role` values may sign in to each app. The operations console
 * admits both staff roles; the two mobile apps admit exactly one role each.
 *
 * A phone maps to exactly one role (`users.phone_e164` is unique), so this is a
 * total mapping of account -> permitted front end.
 */
export const AUTH_APP_ROLES: Record<AuthApp, readonly UserRole[]> = {
  parent: ['parent'],
  teacher: ['teacher'],
  admin: ['admin', 'super_admin'],
};

/** Whether an account holding `role` is allowed to sign in to `app`. */
export function roleAllowedForApp(app: AuthApp, role: string): boolean {
  return (AUTH_APP_ROLES[app] as readonly string[]).includes(role);
}

/** Human label for a role, used in the "you're in the wrong app" message. */
const ROLE_LABEL: Record<string, string> = {
  parent: 'a parent',
  teacher: 'a tutor',
  admin: 'an administrator',
  super_admin: 'an administrator',
  system: 'a system account',
};

/** Which app an account holding `role` should be using instead. */
const ROLE_APP_LABEL: Record<string, string> = {
  parent: 'the Sua Parent app',
  teacher: 'the Sua Teacher app',
  admin: 'the Sua operations console',
  super_admin: 'the Sua operations console',
};

/**
 * The message shown when an account signs in to the wrong app. Shared so the
 * server's 403 and the clients' own defence-in-depth check read identically.
 */
export function wrongAppMessage(role: string): string {
  const who = ROLE_LABEL[role] ?? 'a different kind of account';
  const where = ROLE_APP_LABEL[role];
  return where
    ? `This number is registered as ${who}. Please sign in with ${where}.`
    : `This number is registered as ${who} and cannot sign in here.`;
}
