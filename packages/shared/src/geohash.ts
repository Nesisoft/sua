/**
 * Encoding a coordinate to a COARSE geohash cell.
 *
 * Sua stores a tutor's service area as a geohash5 (~5km) and nothing finer —
 * that is the privacy rule discovery is built on (the server decodes it back to
 * a centroid for the distance sort). Precise coordinates are disclosed on
 * exactly one path, the per-contract meeting point, and never here.
 *
 * This lives in shared because the tutor app needs it to turn a device fix into
 * a cell before it is sent; the server only ever decodes.
 */
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/** Roughly how wide a geohash5 cell is. Used for copy, not for maths. */
export const GEOHASH5_APPROX_KM = 5;

/**
 * Encode to `precision` characters. 5 is the only precision Sua stores — a
 * longer one would be a finer location than the privacy rule permits, so the
 * default is deliberately the coarse one rather than a "maximum detail" default.
 */
export function encodeGeohash(lat: number, lng: number, precision = 5): string {
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let even = true;
  let bit = 0;
  let idx = 0;
  let out = '';

  while (out.length < precision) {
    if (even) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        idx = idx * 2 + 1;
        lngMin = mid;
      } else {
        idx *= 2;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        idx = idx * 2 + 1;
        latMin = mid;
      } else {
        idx *= 2;
        latMax = mid;
      }
    }
    even = !even;
    bit += 1;
    if (bit === 5) {
      out += BASE32[idx];
      bit = 0;
      idx = 0;
    }
  }
  return out;
}

/** Whether a string could be a geohash at all — the server rejects the rest. */
export function isGeohash(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v.length > 0 && [...v].every((c) => BASE32.includes(c));
}

// --- decoding + distance (moved here from api/src/common/geohash.ts) ----------
//
// One module, because the encoder and the decoder have to agree on the bit
// interleaving: split across packages, a sign slip on one side is invisible
// until a tutor shows up in the wrong region. Keeping them together also makes
// the round-trip the unit test can actually assert.

export interface LatLng {
  lat: number;
  lng: number;
}

/** Decode a geohash to the centroid of its cell. Throws on an invalid character. */
export function decodeGeohash(geohash: string): LatLng {
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let even = true;

  for (const ch of geohash.toLowerCase()) {
    const idx = BASE32.indexOf(ch);
    if (idx === -1) {
      throw new Error(`Invalid geohash character: ${ch}`);
    }
    for (let bit = 4; bit >= 0; bit--) {
      const b = (idx >> bit) & 1;
      if (even) {
        const mid = (lngMin + lngMax) / 2;
        if (b) lngMin = mid;
        else lngMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (b) latMin = mid;
        else latMax = mid;
      }
      even = !even;
    }
  }
  return { lat: (latMin + latMax) / 2, lng: (lngMin + lngMax) / 2 };
}

/** Great-circle distance between two points, in kilometres. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Distance in km between two geohashes' centroids, or null if either is invalid. */
export function geohashDistanceKm(a: string, b: string): number | null {
  try {
    return haversineKm(decodeGeohash(a), decodeGeohash(b));
  } catch {
    return null;
  }
}
