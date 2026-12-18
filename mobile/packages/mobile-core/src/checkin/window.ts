import { CHECKIN_OPENS_MINUTES_BEFORE, checkinIsOpen, checkinOpensAt } from '@sua/shared';

/**
 * What to tell someone who is not allowed to check in yet, or null once they
 * are. Mirrors the API's rule (decision 2026-12): check-in opens
 * CHECKIN_OPENS_MINUTES_BEFORE minutes before the lesson starts.
 *
 * Pure, so it is tested without React; times are in the device's own time
 * zone, like every other time in the apps.
 */
export function checkinClosedNote(scheduledStart: string, now: Date = new Date()): string | null {
  if (checkinIsOpen(scheduledStart, now)) return null;
  const opens = checkinOpensAt(scheduledStart);
  const time = opens.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const sameDay = opens.toDateString() === now.toDateString();
  const when = sameDay
    ? `at ${time}`
    : `on ${opens.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} at ${time}`;
  return `Check-in opens ${when}, ${CHECKIN_OPENS_MINUTES_BEFORE} minutes before the lesson.`;
}

/**
 * How long to wait before checking again. setTimeout stores its delay in a
 * signed 32-bit integer and fires AT ONCE above that, so a lesson weeks away
 * would otherwise re-render in a tight loop; capped at an hour instead.
 */
export function msUntilCheckinOpens(scheduledStart: string, now: Date = new Date()): number | null {
  if (checkinIsOpen(scheduledStart, now)) return null;
  return Math.min(60 * 60_000, Math.max(0, checkinOpensAt(scheduledStart).getTime() - now.getTime()));
}
