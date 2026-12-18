import { checkinClosedNote, msUntilCheckinOpens } from './window';

describe('check-in window (app side)', () => {
  const start = '2026-12-18T16:00:00.000Z';

  it('says when check-in opens, then nothing once it is open', () => {
    const note = checkinClosedNote(start, new Date('2026-12-18T15:00:00.000Z'));
    expect(note).toMatch(/^Check-in opens (at|on) .+, 15 minutes before the lesson\.$/);
    expect(checkinClosedNote(start, new Date('2026-12-18T15:45:00.000Z'))).toBeNull();
  });

  it('waits exactly until the window opens, capped at an hour', () => {
    expect(msUntilCheckinOpens(start, new Date('2026-12-18T15:40:00.000Z'))).toBe(5 * 60_000);
    expect(msUntilCheckinOpens(start, new Date('2026-12-01T00:00:00.000Z'))).toBe(60 * 60_000);
    expect(msUntilCheckinOpens(start, new Date('2026-12-18T15:50:00.000Z'))).toBeNull();
  });

  it('never blocks on a start time it cannot read', () => {
    expect(checkinClosedNote('garbage', new Date())).toBeNull();
    expect(msUntilCheckinOpens('garbage', new Date())).toBeNull();
  });
});
