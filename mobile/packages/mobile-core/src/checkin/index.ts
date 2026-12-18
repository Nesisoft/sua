import { useEffect, useState } from 'react';
import { checkinClosedNote, msUntilCheckinOpens } from './window';

export { checkinClosedNote, msUntilCheckinOpens } from './window';

/**
 * Whether check-in is open for a lesson, re-checked by itself at the moment it
 * opens (one timer, not a once-a-second tick), so a tutor waiting on the screen
 * sees the button come alive without touching anything.
 */
export function useCheckinWindow(scheduledStart: string | undefined): { open: boolean; note: string | null } {
  const [now, setNow] = useState(() => new Date());
  const wait = scheduledStart ? msUntilCheckinOpens(scheduledStart, now) : null;
  useEffect(() => {
    if (wait === null) return;
    // +250ms so the wake lands just after the boundary, not a frame before it.
    const t = setTimeout(() => setNow(new Date()), wait + 250);
    return () => clearTimeout(t);
  }, [wait]);
  const note = scheduledStart ? checkinClosedNote(scheduledStart, now) : null;
  return { open: note === null, note };
}
