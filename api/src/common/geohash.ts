/**
 * Minimal geohash decoding + great-circle distance for coarse proximity search.
 * We store only ~5km geohash5 cells (privacy, §2.4), so distances are inherently
 * approximate — good enough for "teachers near me" without PostGIS.
 */
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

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
