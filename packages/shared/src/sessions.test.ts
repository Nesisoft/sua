import { describe, expect, it } from 'vitest';
import { CHECKIN_OPENS_MINUTES_BEFORE, checkinIsOpen, checkinOpensAt } from './sessions';

describe('check-in window', () => {
  const start = '2026-12-18T16:00:00.000Z';

  it('opens 15 minutes before the start', () => {
    expect(CHECKIN_OPENS_MINUTES_BEFORE).toBe(15);
    expect(checkinOpensAt(start).toISOString()).toBe('2026-12-18T15:45:00.000Z');
  });

  it('is closed a moment before and open from the minute it opens', () => {
    expect(checkinIsOpen(start, new Date('2026-12-18T15:44:59.999Z'))).toBe(false);
    expect(checkinIsOpen(start, new Date('2026-12-18T15:45:00.000Z'))).toBe(true);
    expect(checkinIsOpen(new Date(start), new Date('2026-12-18T17:00:00.000Z'))).toBe(true);
  });

  it('reads an unparseable start time as open, leaving the API to decide', () => {
    expect(checkinIsOpen('not a date', new Date('2026-12-18T00:00:00.000Z'))).toBe(true);
  });
});
