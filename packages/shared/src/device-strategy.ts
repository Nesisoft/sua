/**
 * Age-based student-device strategy (Phase 7). Which device a ward uses for
 * virtual sessions depends on their school level (architecture §9.1):
 *   Primary  → the parent's device (youngest learners; no own device)
 *   JHS      → their own device, but the parent is notified of every action
 *   SHS/Tertiary → their own device
 * Derived from the ward's `level_id` (curriculum_levels seed: 1=Primary, 2=JHS,
 * 3=SHS, 4=Tertiary). This is a default the client uses to pick the join flow.
 */

export const WARD_DEVICE_STRATEGIES = [
  'parent_device',
  'own_device_with_parent_notify',
  'own_device',
] as const;
export type WardDeviceStrategy = (typeof WARD_DEVICE_STRATEGIES)[number];

/** Map a curriculum level id to the recommended device strategy. */
export function deviceStrategyForLevel(levelId: number | null | undefined): WardDeviceStrategy {
  switch (levelId) {
    case 1: // Primary
      return 'parent_device';
    case 2: // JHS
      return 'own_device_with_parent_notify';
    case 3: // SHS
    case 4: // Tertiary
      return 'own_device';
    default:
      // Unknown / unset level: safest default is the parent's device.
      return 'parent_device';
  }
}
