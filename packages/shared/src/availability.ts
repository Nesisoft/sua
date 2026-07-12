/**
 * Teacher weekly availability (recurring windows) + the slot math shared by the
 * parent booking picker and the server-side booking validation. A teacher
 * declares recurring windows ("Mon 15:00–18:00"); a booking's session slot must
 * fit entirely inside one window (availability) and not overlap another of the
 * teacher's booked slots (double-booking).
 */

/** A recurring weekly availability window. Times are 'HH:MM' (24h); weekday 0=Sun … 6=Sat. */
export interface TeacherAvailabilityWindow {
  weekday: number;
  startTime: string;
  endTime: string;
}

/** Minutes since midnight for an 'HH:MM' (or 'HH:MM:SS') time. */
export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
}

/** True when `[startTime, startTime+durationMinutes)` fits inside one window on `weekday`. */
export function slotWithinWindows(
  weekday: number,
  startTime: string,
  durationMinutes: number,
  windows: TeacherAvailabilityWindow[],
): boolean {
  const start = timeToMinutes(startTime);
  const end = start + durationMinutes;
  return windows.some(
    (w) =>
      w.weekday === weekday &&
      timeToMinutes(w.startTime) <= start &&
      end <= timeToMinutes(w.endTime),
  );
}

/** True when two same-weekday slots overlap in time (used to prevent double-booking). */
export function slotsOverlap(
  aWeekday: number,
  aStart: string,
  aDurationMinutes: number,
  bWeekday: number,
  bStart: string,
  bDurationMinutes: number,
): boolean {
  if (aWeekday !== bWeekday) return false;
  const as = timeToMinutes(aStart);
  const ae = as + aDurationMinutes;
  const bs = timeToMinutes(bStart);
  const be = bs + bDurationMinutes;
  return as < be && bs < ae;
}

/** Validate a set of windows: valid weekday/time, end after start, no self-overlap on a weekday. */
export function validateAvailabilityWindows(windows: TeacherAvailabilityWindow[]): string | null {
  for (const w of windows) {
    if (!Number.isInteger(w.weekday) || w.weekday < 0 || w.weekday > 6) return 'weekday must be 0–6';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(w.startTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(w.endTime)) {
      return 'times must be HH:MM (24h)';
    }
    if (timeToMinutes(w.endTime) <= timeToMinutes(w.startTime)) return 'endTime must be after startTime';
  }
  for (let i = 0; i < windows.length; i++) {
    for (let j = i + 1; j < windows.length; j++) {
      const a = windows[i];
      const b = windows[j];
      if (
        a.weekday === b.weekday &&
        timeToMinutes(a.startTime) < timeToMinutes(b.endTime) &&
        timeToMinutes(b.startTime) < timeToMinutes(a.endTime)
      ) {
        return 'availability windows must not overlap on the same day';
      }
    }
  }
  return null;
}
