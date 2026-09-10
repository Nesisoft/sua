import { geoUri, isPlausibleCoordinate, mapsUrl, telUri } from './meeting-point';

// Accra, roughly. Used throughout so a wrong hemisphere is obvious on sight.
const LAT = 5.6037;
const LNG = -0.187;

describe('geoUri', () => {
  it('drops a pin rather than only centring the view', () => {
    // The `q=` duplicate is the part that makes a marker appear.
    expect(geoUri(LAT, LNG)).toBe('geo:5.6037,-0.187?q=5.6037,-0.187');
  });

  it('carries the label so the tutor sees it in their map app', () => {
    expect(geoUri(LAT, LNG, 'Blue gate')).toBe('geo:5.6037,-0.187?q=5.6037,-0.187(Blue%20gate)');
  });

  it('encodes a label that would otherwise break the URI', () => {
    // Ampersands and hashes in "Flat 3 & 4, #12" would truncate the parameter.
    const uri = geoUri(LAT, LNG, 'Flat 3 & 4, #12');
    expect(uri).toContain('%26');
    expect(uri).toContain('%2312');
    expect(uri).not.toMatch(/[&#]12/);
  });

  it('treats a null label as no label', () => {
    expect(geoUri(LAT, LNG, null)).toBe(geoUri(LAT, LNG));
  });
});

describe('mapsUrl', () => {
  it('builds a key-free universal Google Maps link', () => {
    expect(mapsUrl(LAT, LNG)).toBe('https://www.google.com/maps/search/?api=1&query=5.6037,-0.187');
  });
});

describe('telUri', () => {
  it('keeps E.164 intact, + included', () => {
    expect(telUri('+233241234567')).toBe('tel:+233241234567');
  });
});

describe('isPlausibleCoordinate', () => {
  it('accepts a real Accra pin', () => {
    expect(isPlausibleCoordinate(LAT, LNG)).toBe(true);
  });

  it('rejects null island', () => {
    // 0,0 is ~380km off the Ghanaian coast — plausible enough on a zoomed-out
    // map of Ghana to slip through, which is why it is rejected by name.
    expect(isPlausibleCoordinate(0, 0)).toBe(false);
  });

  it('rejects out-of-range values', () => {
    expect(isPlausibleCoordinate(91, 0)).toBe(false);
    expect(isPlausibleCoordinate(0, 181)).toBe(false);
    expect(isPlausibleCoordinate(-90.1, 12)).toBe(false);
  });

  it('rejects NaN and Infinity', () => {
    // A failed parse or a division in the client must never reach the API.
    expect(isPlausibleCoordinate(Number.NaN, LNG)).toBe(false);
    expect(isPlausibleCoordinate(LAT, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('accepts a legitimate coordinate that is zero on one axis', () => {
    // The prime meridian runs through Ghana, so lng 0 is a real place here.
    expect(isPlausibleCoordinate(5.6037, 0)).toBe(true);
  });
});
