import { serviceAreaSatisfied, type TeacherProfileDto } from '@sua/shared';

/**
 * Why a tutor is not showing up in parent search.
 *
 * Mirrors the server's discovery gate (`TeachersService.enrichPublic` +
 * `listPublic`), which requires ALL of: verification approved, the user active,
 * accepting bookings, at least one availability window, and at least one priced
 * level, and — after a revised Child Safety policy's grace period — the current
 * version signed. Miss any one and the tutor is silently absent from `GET /teachers` —
 * no error, nothing in the app, just no bookings ever arriving.
 *
 * `user.status` is not represented: a suspended account is rejected at the JWT
 * layer, so a tutor can never be looking at their own app in that state.
 *
 * `no_service_area` is the one SOFT blocker: the server does not exclude a
 * tutor without an area, it just cannot compute a distance for them — so they
 * sort last with nothing beside their name, and drop out entirely when a family
 * filters for tutors nearby. The copy says exactly that; claiming they are
 * absent from search would be untrue.
 *
 * Keep this in lock-step with enrichPublic. If a gate is added there and not
 * here, tutors get told they are live when they are not.
 */
export type DiscoveryBlocker =
  | 'not_approved'
  | 'child_safety'
  | 'no_levels'
  | 'no_availability'
  | 'no_service_area'
  | 'paused';

/**
 * Does this blocker make the tutor ABSENT from search, or merely unmeasurable?
 *
 * Every blocker but `no_service_area` is a `where` clause or a `continue` in
 * `enrichPublic` — the tutor is not in the results at all. A missing service
 * area only costs them the distance beside their name and the nearby filter.
 * Screens that report "are you findable?" must tell these apart, or they go back
 * to saying "not in search yet" to a tutor who IS in search.
 */
export function blocksDiscovery(blocker: DiscoveryBlocker): boolean {
  return blocker !== 'no_service_area';
}

/**
 * Every reason this tutor is invisible, in the order they should be fixed.
 * Empty means they are discoverable.
 */
export function discoveryBlockers(profile: TeacherProfileDto | undefined): DiscoveryBlocker[] {
  if (!profile) return [];
  const blockers: DiscoveryBlocker[] = [];
  if (profile.verificationStatus !== 'approved') {
    // Nothing else is actionable yet — levels and availability are collected
    // during onboarding, and pausing is meaningless before going live.
    return ['not_approved'];
  }
  // Past the grace for a revised Child Safety policy they have not signed
  // (decision 6B) — the server's `ChildSafetyRenewalService.hiddenAmong`. First,
  // because it is the one about children, and the quickest to clear.
  if (profile.childSafetyRenewal?.hidden) blockers.push('child_safety');
  if ((profile.levels ?? []).length === 0) blockers.push('no_levels');
  if ((profile.availabilityWindows ?? []).length === 0) blockers.push('no_availability');
  // Soft, and exempt for an online-only tutor — same rule the server's
  // gate-2 `canSubmit` applies, from the same function.
  if (!serviceAreaSatisfied(profile.capability, profile.serviceGeohash5)) {
    blockers.push('no_service_area');
  }
  if (!profile.acceptingBookings) blockers.push('paused');
  return blockers;
}

export interface VisibilityHint {
  /** The blocker to act on first — what a CTA should route to. */
  primary: DiscoveryBlocker;
  title: string;
  detail: string;
  /** True when the tutor chose this (a self-pause), so the tone stays neutral. */
  deliberate: boolean;
}

/**
 * One card's worth of copy for a set of blockers. Leads with the CONSEQUENCE —
 * a tutor who has finished onboarding has no reason to guess that an unset
 * timetable is why the app is quiet.
 */
export function visibilityHint(blockers: DiscoveryBlocker[]): VisibilityHint | null {
  if (blockers.length === 0) return null;

  const setup = blockers.filter((b) => b === 'no_levels' || b === 'no_availability');
  if (setup.length === 2) {
    return {
      primary: 'no_levels',
      title: 'You’re not appearing in search yet',
      detail:
        'Families need two things to book you: the classes you teach with your rate, and the times you’re free each week.',
      deliberate: false,
    };
  }
  const primary = blockers[0]!;
  switch (primary) {
    case 'child_safety':
      return {
        primary,
        title: 'New families can’t find you yet',
        detail:
          'Sua has updated its Child Safety policy. Read it and sign it to appear in search again. Lessons already booked carry on.',
        deliberate: false,
      };
    case 'not_approved':
      return {
        primary,
        title: 'Verification in progress',
        detail: 'You’ll appear in search for families once your verification is approved.',
        deliberate: false,
      };
    case 'no_levels':
      return {
        primary,
        title: 'You’re not appearing in search yet',
        detail:
          'Families search by their child’s class. Add the classes you teach and your per-session rate to show up.',
        deliberate: false,
      };
    case 'no_availability':
      return {
        primary,
        title: 'You’re not appearing in search yet',
        detail:
          'Families can only book times you’ve marked free. Add your weekly availability to show up in search.',
        deliberate: false,
      };
    case 'no_service_area':
      return {
        primary,
        title: 'Families nearby can’t find you',
        detail:
          'Parents search by distance from home. Without your area you show up last with no distance beside your name — and you’re left out completely when a family filters for tutors near them.',
        deliberate: false,
      };
    case 'paused':
      return {
        primary,
        title: 'New bookings are paused',
        detail:
          'You’re hidden from search while paused. Your existing sessions carry on as normal.',
        deliberate: true,
      };
  }
}
