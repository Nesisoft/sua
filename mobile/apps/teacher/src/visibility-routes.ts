import type { DiscoveryBlocker } from '@sua/mobile-core';

/**
 * Where a tutor goes to clear each reason they are missing from — or buried in —
 * parent search.
 *
 * Shared by Home and Profile so the two screens can never send a tutor to
 * different places for the same gap. Typed as a full Record, so adding a
 * blocker to the union fails to compile until it has a route.
 */
export const FIX_ROUTE: Record<DiscoveryBlocker, string> = {
  not_approved: '/(onboarding)',
  child_safety: '/child-safety',
  no_levels: '/levels',
  no_availability: '/availability',
  no_service_area: '/profile-details',
  paused: '/(tabs)/profile',
};
