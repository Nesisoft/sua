import { androidMapsEnabled } from './android-maps';

const withKey = { android: { config: { googleMaps: { apiKey: 'AIza-real' } } } };

describe('androidMapsEnabled', () => {
  it('stays off when only a key is configured', () => {
    // The state both apps are in today: a key is present, but its project has
    // billing disabled, so rendering would give a grey box.
    expect(androidMapsEnabled(withKey)).toBe(false);
  });

  it('stays off when only the flag is set', () => {
    // Enabled with nothing behind it is a guaranteed grey box.
    expect(androidMapsEnabled({ extra: { androidMapsEnabled: true } })).toBe(false);
  });

  it('turns on only when the flag and a key agree', () => {
    expect(androidMapsEnabled({ ...withKey, extra: { androidMapsEnabled: true } })).toBe(true);
  });

  it('treats a truthy non-boolean flag as off', () => {
    // app.json is hand-edited; "false" and "true" are both truthy strings, and
    // coercing either into a map is exactly the silent failure this prevents.
    for (const flag of ['true', 'false', 1, {}]) {
      expect(androidMapsEnabled({ ...withKey, extra: { androidMapsEnabled: flag } })).toBe(false);
    }
  });

  it('treats a blank or absent key as no key', () => {
    const on = { extra: { androidMapsEnabled: true } };
    expect(androidMapsEnabled({ ...on, android: { config: { googleMaps: { apiKey: '   ' } } } })).toBe(false);
    expect(androidMapsEnabled({ ...on, android: { config: {} } })).toBe(false);
    expect(androidMapsEnabled({ ...on, android: null })).toBe(false);
  });

  it('survives a missing config entirely', () => {
    // Constants.expoConfig is typed nullable and really can be null.
    expect(androidMapsEnabled(null)).toBe(false);
    expect(androidMapsEnabled(undefined)).toBe(false);
    expect(androidMapsEnabled({})).toBe(false);
  });
});
