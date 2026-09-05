import type { TeacherProfileDto } from '@sua/shared';
import { discoveryBlockers, visibilityHint } from './visibility';

/**
 * These assertions encode the server's discovery gate. If enrichPublic changes,
 * one of them should start failing — that is the point.
 */

function profile(over: Partial<TeacherProfileDto> = {}): TeacherProfileDto {
  return {
    verificationStatus: 'approved',
    acceptingBookings: true,
    levels: [{ levelId: 3, levelCode: 'SHS', levelName: 'SHS', hourlyRateMinor: 9000, currency: 'GHS' }],
    availabilityWindows: [{ weekday: 1, startTime: '16:00', endTime: '19:00' }],
    ...over,
  } as unknown as TeacherProfileDto;
}

describe('discoveryBlockers', () => {
  it('reports nothing when the tutor meets every gate', () => {
    expect(discoveryBlockers(profile())).toEqual([]);
    expect(visibilityHint([])).toBeNull();
  });

  it('reports only verification while unapproved — the rest is not yet actionable', () => {
    expect(discoveryBlockers(profile({ verificationStatus: 'under_review', levels: [], availabilityWindows: [] })))
      .toEqual(['not_approved']);
  });

  it('reports an unset timetable — the case a tutor cannot otherwise guess', () => {
    expect(discoveryBlockers(profile({ availabilityWindows: [] }))).toEqual(['no_availability']);
    expect(visibilityHint(['no_availability'])).toMatchObject({
      primary: 'no_availability',
      deliberate: false,
    });
    expect(visibilityHint(['no_availability'])!.detail).toMatch(/weekly availability/i);
  });

  it('reports missing levels too — availability alone does not make a tutor bookable', () => {
    expect(discoveryBlockers(profile({ levels: [] }))).toEqual(['no_levels']);
    expect(visibilityHint(['no_levels'])!.detail).toMatch(/class/i);
  });

  it('collapses both setup gaps into one message rather than nagging twice', () => {
    const blockers = discoveryBlockers(profile({ levels: [], availabilityWindows: [] }));
    expect(blockers).toEqual(['no_levels', 'no_availability']);
    const hint = visibilityHint(blockers)!;
    expect(hint.primary).toBe('no_levels');
    expect(hint.detail).toMatch(/classes you teach/i);
    expect(hint.detail).toMatch(/times you’re free/i);
  });

  it('treats a self-pause as deliberate, not a fault', () => {
    expect(discoveryBlockers(profile({ acceptingBookings: false }))).toEqual(['paused']);
    const hint = visibilityHint(['paused'])!;
    expect(hint.deliberate).toBe(true);
    expect(hint.title).toMatch(/paused/i);
  });

  it('orders a pause last, so a real setup gap is what the tutor is sent to fix', () => {
    expect(discoveryBlockers(profile({ availabilityWindows: [], acceptingBookings: false })))
      .toEqual(['no_availability', 'paused']);
  });

  it('says nothing while the profile is still loading', () => {
    expect(discoveryBlockers(undefined)).toEqual([]);
  });
});
