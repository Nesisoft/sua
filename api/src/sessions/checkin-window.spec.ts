import { BadRequestException } from '@nestjs/common';
import { assertCheckinOpen } from './checkin-window';

describe('assertCheckinOpen', () => {
  // 16:00 in Accra (UTC+0) on Fri 18 Dec 2026.
  const start = new Date('2026-12-18T16:00:00.000Z');

  it('refuses before the window, naming when it opens in Accra', () => {
    const now = new Date('2026-12-18T15:44:59.000Z');
    expect(() => assertCheckinOpen(start, now)).toThrow(BadRequestException);
    expect(() => assertCheckinOpen(start, now)).toThrow(
      'Check-in opens today at 3:45pm, 15 minutes before the lesson starts.',
    );
  });

  it('opens exactly 15 minutes before the start', () => {
    expect(() => assertCheckinOpen(start, new Date('2026-12-18T15:45:00.000Z'))).not.toThrow();
  });

  it('stays open once the lesson has started', () => {
    expect(() => assertCheckinOpen(start, new Date('2026-12-18T16:30:00.000Z'))).not.toThrow();
  });

  it('says "tomorrow" for a lesson the next Accra day', () => {
    const now = new Date('2026-12-17T20:00:00.000Z');
    expect(() => assertCheckinOpen(start, now)).toThrow('Check-in opens tomorrow at 3:45pm');
  });
});
