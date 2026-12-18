import { BadRequestException } from '@nestjs/common';
import { CHECKIN_OPENS_MINUTES_BEFORE, checkinIsOpen, checkinOpensAt } from '@sua/shared';
import { whenPhrase } from '../comms/notification-content';

/**
 * Refuse a check-in that comes before the window opens (decision 2026-12).
 *
 * Applies to the steps that START a lesson: a tutor's in-person arrival, and
 * either side's first tap on an online lesson. Everything after that (re-showing
 * the code, scanning it, rejoining an open call) is already inside the window,
 * because nothing can reach those states without passing through here first.
 *
 * The time is said in Accra, the same way the reminders say it, so the person
 * reading it knows exactly when to try again.
 */
export function assertCheckinOpen(scheduledStart: Date, now: Date = new Date()): void {
  if (checkinIsOpen(scheduledStart, now)) return;
  const when = whenPhrase(checkinOpensAt(scheduledStart).toISOString(), now);
  throw new BadRequestException(
    when
      ? `Check-in opens ${when}, ${CHECKIN_OPENS_MINUTES_BEFORE} minutes before the lesson starts.`
      : `Check-in opens ${CHECKIN_OPENS_MINUTES_BEFORE} minutes before the lesson starts.`,
  );
}
