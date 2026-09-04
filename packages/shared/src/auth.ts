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

/**
 * The message shown when an account signs in to the wrong app. Shared so the
 * server's 403 and the clients' own defence-in-depth check read identically.
 *
 * Deliberately says NOTHING about the account — not its role, not which app it
 * belongs to. The rejection already tells the caller "this number is not a
 * <this app> account", and that much is unavoidable; naming the actual role on
 * top of that would hand an unrecognised caller a free account-type oracle
 * (notably marking out staff numbers). The role IS recorded server-side, in the
 * warn log and the `user.login_rejected_wrong_app` audit row, where ops needs it.
 *
 * Clients add their own static "which app is which" hint alongside this — that
 * copy belongs to the client, not the server, and is role-blind either way.
 */
export function wrongAppMessage(): string {
  return 'This number can’t sign in here. Please check that you’re using the right Sua app.';
}
