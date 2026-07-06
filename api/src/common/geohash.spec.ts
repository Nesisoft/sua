import { decodeGeohash, geohashDistanceKm, haversineKm } from './geohash';

describe('geohash', () => {
  it('decodes a known geohash near its true location', () => {
    // 'ww8p1r4t8' ≈ (37.83, 112.57); the 5-char prefix lands in the same cell.
    const { lat, lng } = decodeGeohash('ww8p1');
    expect(lat).toBeCloseTo(37.83, 0);
    expect(lng).toBeCloseTo(112.57, 0);
  });

  it('measures distance between Accra-area cells (coarse)', () => {
    // Two nearby Accra geohash5 cells should be a small number of km apart.
    const d = geohashDistanceKm('gbjk2', 'gbjk2');
    expect(d).toBe(0);
    const near = geohashDistanceKm('gbjk2', 'gbjk3');
    expect(near).not.toBeNull();
    expect(near as number).toBeLessThan(20);
  });

  it('returns null for an invalid geohash', () => {
    expect(geohashDistanceKm('gbjk2', 'invalid-!')).toBeNull();
  });

  it('haversine is ~0 for identical points and positive otherwise', () => {
    expect(haversineKm({ lat: 5.6, lng: -0.2 }, { lat: 5.6, lng: -0.2 })).toBeCloseTo(0, 5);
    expect(haversineKm({ lat: 5.6, lng: -0.2 }, { lat: 6.6, lng: -0.2 })).toBeGreaterThan(100);
  });
});
