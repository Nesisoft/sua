/**
 * Whether the ANDROID map may be shown — the decision, with no React Native in
 * it, so it can actually be tested. The picker supplies `Constants.expoConfig`.
 *
 * A configured key alone is NOT the gate, and that is the whole point. A key
 * only says somebody pasted a string into app.json. Google still refuses to
 * render unless BOTH:
 *
 *   (a) the key's Cloud project has BILLING enabled — Google lists that beside
 *       the key itself as required setup for an Android map; and
 *   (b) the key's Android restrictions name this app's package AND its signing
 *       certificate — which differ per app, so one key does not cover both.
 *
 * Neither is observable from inside the app, and when either is missing the
 * native view mounts anyway and paints a GREY RECTANGLE with an auth error in
 * logcat. A blank box that looks broken is worse than no map, which is this
 * gate's entire reason to exist — so the key can only ever be half of it.
 *
 * `extra.androidMapsEnabled` is the other half: an explicit, human-set
 * assertion that billing and the restrictions were actually checked for THIS
 * app. It is `false` in both apps today, because the shared key's project was
 * confirmed to have billing disabled (the Geocoding API answers "You must
 * enable Billing on the Google Cloud Project"), so neither app can render a
 * Google map whatever its key says. Flip it per app once that is fixed.
 *
 * The picker stays fully usable either way: "use my current location" needs no
 * key, no billing and no Google Cloud at all.
 *
 * iOS never reaches this. expo-maps renders APPLE Maps there
 * (`expo-module.config.json` lists only `MapsModule`/`AppleMapsModule` for
 * apple), which needs no Google key, no billing and no Google Cloud API.
 */
export interface ExpoMapsConfig {
  android?: { config?: { googleMaps?: { apiKey?: string } } } | null;
  extra?: { androidMapsEnabled?: unknown } | null;
}

export function androidMapsEnabled(config: ExpoMapsConfig | null | undefined): boolean {
  // `=== true` is deliberate: a missing, string or otherwise malformed flag must
  // read as OFF. Truthiness would turn the literal string "false" into a map.
  if (config?.extra?.androidMapsEnabled !== true) return false;
  const key = config?.android?.config?.googleMaps?.apiKey;
  return typeof key === 'string' && key.trim().length > 0;
}

/**
 * The native module behind the platform's map view, or null where expo-maps has
 * none (web). `requireNativeView('ExpoAppleMaps')` / `('ExpoGoogleMaps')` in
 * expo-maps' own build, matching `Name(...)` in its Swift and Kotlin modules.
 *
 * The picker asks for this module before it uses the map, because expo-maps'
 * JavaScript resolves wherever it sits in node_modules while its NATIVE half is
 * linked only into a build whose app lists expo-maps itself — and never into
 * Expo Go. Without it `requireNativeView` does not throw; the view renders as an
 * empty box, the same dead rectangle the Android gate above exists to prevent.
 */
export function mapNativeModule(os: string): 'ExpoAppleMaps' | 'ExpoGoogleMaps' | null {
  if (os === 'ios') return 'ExpoAppleMaps';
  if (os === 'android') return 'ExpoGoogleMaps';
  return null;
}
