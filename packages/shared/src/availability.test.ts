import {
  slotWithinWindows,
  slotsOverlap,
  validateAvailabilityWindows,
  type TeacherAvailabilityWindow,
} from './availability';

const windows: TeacherAvailabilityWindow[] = [
  { weekday: 1, startTime: '15:00', endTime: '18:00' },
  { weekday: 3, startTime: '09:00', endTime: '12:00' },
];

describe('slotWithinWindows', () => {
  it('accepts a slot fully inside a window', () => {
    expect(slotWithinWindows(1, '16:00', 60, windows)).toBe(true);
    expect(slotWithinWindows(1, '15:00', 180, windows)).toBe(true); // exactly fills the window
  });
  it('rejects a slot outside the window / on the wrong day / running past the end', () => {
    expect(slotWithinWindows(1, '09:00', 60, windows)).toBe(false); // too early
    expect(slotWithinWindows(2, '16:00', 60, windows)).toBe(false); // no window that day
    expect(slotWithinWindows(1, '17:30', 60, windows)).toBe(false); // ends 18:30 > 18:00
  });
  it('handles HH:MM:SS window times (DB format)', () => {
    expect(slotWithinWindows(1, '16:00', 60, [{ weekday: 1, startTime: '15:00:00', endTime: '18:00:00' }])).toBe(true);
  });
});

describe('slotsOverlap', () => {
  it('detects same-day overlap and ignores different days', () => {
    expect(slotsOverlap(1, '16:00', 60, 1, '16:30', 60)).toBe(true);
    expect(slotsOverlap(1, '16:00', 60, 1, '17:00', 60)).toBe(false); // back-to-back, no overlap
    expect(slotsOverlap(1, '16:00', 60, 2, '16:00', 60)).toBe(false); // different weekday
  });
});

describe('validateAvailabilityWindows', () => {
  it('accepts valid, non-overlapping windows', () => {
    expect(validateAvailabilityWindows(windows)).toBeNull();
  });
  it('rejects end<=start, bad times, and same-day overlaps', () => {
    expect(validateAvailabilityWindows([{ weekday: 1, startTime: '18:00', endTime: '15:00' }])).not.toBeNull();
    expect(validateAvailabilityWindows([{ weekday: 1, startTime: '25:00', endTime: '26:00' }])).not.toBeNull();
    expect(
      validateAvailabilityWindows([
        { weekday: 1, startTime: '15:00', endTime: '18:00' },
        { weekday: 1, startTime: '17:00', endTime: '19:00' },
      ]),
    ).not.toBeNull();
  });
});
