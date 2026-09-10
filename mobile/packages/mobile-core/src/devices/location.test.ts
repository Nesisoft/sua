import { getCurrentFix, isPreciseEnough, ACCEPTABLE_ACCURACY_METRES } from './location';

/**
 * The GPS adapter's two load-bearing behaviours. The picker UI itself is device
 * code, but these two decide whether a parent is sent a tutor to the wrong
 * street, and whether a device without the native module takes the screen down.
 */
describe('getCurrentFix', () => {
  it('degrades instead of throwing when the native module cannot load', async () => {
    // This is the entire reason `expo-location` is imported lazily: in a plain
    // Node environment (and on a device where the module is missing) importing
    // it fails, and a screen must fall back to the map picker rather than
    // crash. If this ever throws, the parent's only route to setting a
    // location is gone.
    await expect(getCurrentFix()).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('isPreciseEnough', () => {
  it('accepts a fix inside the threshold', () => {
    expect(isPreciseEnough({ latitude: 5.6, longitude: -0.18, accuracyMetres: 12 })).toBe(true);
    expect(
      isPreciseEnough({ latitude: 5.6, longitude: -0.18, accuracyMetres: ACCEPTABLE_ACCURACY_METRES }),
    ).toBe(true);
  });

  it('rejects a cell-tower-grade fix', () => {
    // A 2km-radius fix looks perfectly confident on a map and would put a tutor
    // in the wrong neighbourhood, so the parent is asked to nudge the pin.
    expect(isPreciseEnough({ latitude: 5.6, longitude: -0.18, accuracyMetres: 2000 })).toBe(false);
  });

  it('accepts a fix that reports no accuracy at all', () => {
    // Some devices (and the web geolocation shim) omit it. Warning on every
    // such fix would train parents to ignore the warning that matters.
    expect(isPreciseEnough({ latitude: 5.6, longitude: -0.18, accuracyMetres: null })).toBe(true);
  });
});
