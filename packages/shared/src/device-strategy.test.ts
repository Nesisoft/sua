import { deviceStrategyForLevel } from './device-strategy';

describe('deviceStrategyForLevel', () => {
  it('maps Primary to the parent device', () => {
    expect(deviceStrategyForLevel(1)).toBe('parent_device');
  });

  it('maps JHS to own device with parent notifications', () => {
    expect(deviceStrategyForLevel(2)).toBe('own_device_with_parent_notify');
  });

  it('maps SHS and Tertiary to own device', () => {
    expect(deviceStrategyForLevel(3)).toBe('own_device');
    expect(deviceStrategyForLevel(4)).toBe('own_device');
  });

  it('falls back to the parent device for an unknown/unset level', () => {
    expect(deviceStrategyForLevel(null)).toBe('parent_device');
    expect(deviceStrategyForLevel(undefined)).toBe('parent_device');
    expect(deviceStrategyForLevel(99)).toBe('parent_device');
  });
});
