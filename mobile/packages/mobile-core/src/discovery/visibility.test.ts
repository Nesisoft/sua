import type { TeacherProfileDto } from '@sua/shared';
import { blocksDiscovery, discoveryBlockers, visibilityHint } from './visibility';

/**
 * These assertions encode the server's discovery gate. If enrichPublic changes,
 * one of them should start failing — that is the point.
 */

function profile(over: Partial<TeacherProfileDto> = {}): TeacherProfileDto {
  return {
    verificationStatus: 'approved',
    acceptingBookings: true,
    capability: 'both',
    serviceGeohash5: 'ebzze',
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

  it('reports an unsigned Child Safety policy only once its grace has run out, and first', () => {
    const renewal = {
      currentVersion: '2027-01-01',
      signedVersion: '2026-01-01',
      publishedAt: '2027-01-01T00:00:00.000Z',
      deadline: '2027-01-15T00:00:00.000Z',
    };
    // During the grace the tutor is still in search: nothing to report here
    // (Home asks them to sign with its own card).
    expect(discoveryBlockers(profile({ childSafetyRenewal: { ...renewal, hidden: false } }))).toEqual([]);
    const hidden = discoveryBlockers(
      profile({ childSafetyRenewal: { ...renewal, hidden: true }, availabilityWindows: [] }),
    );
    expect(hidden).toEqual(['child_safety', 'no_availability']);
    expect(blocksDiscovery('child_safety')).toBe(true);
    expect(visibilityHint(hidden)).toMatchObject({ primary: 'child_safety', deliberate: false });
    expect(visibilityHint(hidden)!.detail).toMatch(/Child Safety policy/);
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

  it('reports a missing service area — soft, but it costs them every nearby search', () => {
    expect(discoveryBlockers(profile({ serviceGeohash5: null }))).toEqual(['no_service_area']);
    const hint = visibilityHint(['no_service_area'])!;
    expect(hint.deliberate).toBe(false);
    // The server does NOT exclude them, so the copy must not claim it does.
    expect(hint.detail).not.toMatch(/not appearing|won.t appear|invisible/i);
    expect(hint.detail).toMatch(/distance/i);
  });

  it('exempts an online-only tutor — distance is meaningless to them', () => {
    expect(discoveryBlockers(profile({ capability: 'virtual', serviceGeohash5: null }))).toEqual([]);
    // ...but a tutor who teaches in person at all still needs one.
    expect(discoveryBlockers(profile({ capability: 'in_person', serviceGeohash5: null }))).toEqual([
      'no_service_area',
    ]);
    expect(discoveryBlockers(profile({ capability: 'both', serviceGeohash5: '  ' }))).toEqual([
      'no_service_area',
    ]);
  });

  it('puts the hard blockers before the soft one — invisible beats buried', () => {
    const blockers = discoveryBlockers(profile({ availabilityWindows: [], serviceGeohash5: null }));
    expect(blockers).toEqual(['no_availability', 'no_service_area']);
    expect(visibilityHint(blockers)!.primary).toBe('no_availability');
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

  it('separates "absent from search" from "present but unmeasurable"', () => {
    // Every other blocker is a where-clause or a `continue` in enrichPublic.
    for (const b of ['not_approved', 'no_levels', 'no_availability', 'paused'] as const) {
      expect(blocksDiscovery(b)).toBe(true);
    }
    // This one is not: the tutor IS returned, just without a distance. A screen
    // that conflates the two goes back to telling them "not in search yet".
    expect(blocksDiscovery('no_service_area')).toBe(false);
  });

  it('says nothing while the profile is still loading', () => {
    expect(discoveryBlockers(undefined)).toEqual([]);
  });
});
