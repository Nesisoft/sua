import { decodeGeohash, encodeGeohash, geohashDistanceKm, haversineKm, isGeohash } from './geohash';

describe('geohash', () => {
  it('matches the canonical reference encoding', () => {
    // The Wikipedia worked example — an EXTERNAL fixture, not a value this
    // implementation produced. A round-trip alone would pass even if the bit
    // interleaving were inverted, so the absolute check comes first.
    expect(encodeGeohash(42.6, -5.6, 5)).toBe('ezs42');
    expect(encodeGeohash(42.6, -5.6, 9).startsWith('ezs42')).toBe(true);
  });

  it('round-trips a coordinate back into its own cell', () => {
    // Independence Square, Accra. Ghana straddles the prime meridian and sits
    // just north of the equator, so a sign slip on either axis would put every
    // tutor in the Gulf of Guinea — and still look like a valid geohash.
    const accra = { lat: 5.5484, lng: -0.1967 };
    const cell = encodeGeohash(accra.lat, accra.lng);
    const centroid = decodeGeohash(cell);
    expect(haversineKm(accra, centroid)).toBeLessThan(5);
    expect(centroid.lat).toBeGreaterThan(0);
    expect(centroid.lng).toBeLessThan(0);
  });

  it('defaults to the coarse precision Sua actually stores', () => {
    expect(encodeGeohash(5.5484, -0.1967)).toHaveLength(5);
  });

  it('measures distance between two cells and refuses an invalid one', () => {
    const accra = encodeGeohash(5.5484, -0.1967);
    const kumasi = encodeGeohash(6.6885, -1.6244);
    const km = geohashDistanceKm(accra, kumasi) as number;
    // Accra to Kumasi is ~200km as the crow flies.
    expect(km).toBeGreaterThan(180);
    expect(km).toBeLessThan(230);
    expect(geohashDistanceKm(accra, 'not-a-geohash')).toBeNull();
  });

  it('accepts only base32 geohash characters', () => {
    expect(isGeohash('ezs42')).toBe(true);
    expect(isGeohash(' EZS42 ')).toBe(true);
    // a, i, l and o are deliberately absent from the geohash alphabet.
    expect(isGeohash('ezl42')).toBe(false);
    expect(isGeohash('')).toBe(false);
  });

  // --- carried over from api/src/common/geohash.spec.ts with the implementation ---

  it('decodes a known geohash near its true location', () => {
    // 'ww8p1r4t8' ≈ (37.83, 112.57); the 5-char prefix lands in the same cell.
    const { lat, lng } = decodeGeohash('ww8p1');
    expect(lat).toBeCloseTo(37.83, 0);
    expect(lng).toBeCloseTo(112.57, 0);
  });

  it('haversine is ~0 for identical points and positive otherwise', () => {
    expect(haversineKm({ lat: 5.6, lng: -0.2 }, { lat: 5.6, lng: -0.2 })).toBeCloseTo(0, 5);
    expect(haversineKm({ lat: 5.6, lng: -0.2 }, { lat: 6.6, lng: -0.2 })).toBeGreaterThan(100);
  });

  it('reports zero distance between a cell and itself', () => {
    expect(geohashDistanceKm('ezs42', 'ezs42')).toBe(0);
  });
});
