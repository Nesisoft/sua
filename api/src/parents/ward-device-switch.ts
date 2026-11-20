import { ForbiddenException } from '@nestjs/common';

/**
 * Decision 5A: checking a lesson in from a child's own device stays switched
 * off for the pilot.
 *
 * A paired device could only ever OPEN an in-person lesson: closing one is the
 * parent's (close code) and the tutor's (scan) job, so a lesson a child opened
 * sat `open` with nobody present able to end it, and the tutor could not be
 * paid. And the published Child Safety policy expects lessons to happen with a
 * parent or guardian aware and nearby — a child checking a tutor into the home
 * is the case it steers away from. The parent app has not offered pairing since
 * that was found; this closes the server routes too, so nobody can reach the
 * half-built path by calling the API directly.
 *
 * Listing and revoking a device keep working, so a parent can still see and
 * remove anything paired before. Turning this on again needs a ruling on who
 * may close a lesson a child opened (option C in the decisions write-up: the
 * parent ends it remotely), not just this flag.
 */
export const WARD_DEVICE_CHECKIN_OFF =
  "Checking in from a child's own device is switched off. Please check in from the parent's phone.";

export function assertWardDeviceCheckin(enabled: boolean): void {
  if (!enabled) throw new ForbiddenException(WARD_DEVICE_CHECKIN_OFF);
}
