import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import Constants from 'expo-constants';
import type { LessonLocationDto } from '@sua/shared';
import { isPlausibleCoordinate } from '@sua/shared';
import { getCurrentFix, isPreciseEnough, type Fix } from '../devices/location';
import { AlertNote, Button, Field, Muted, SectionTitle } from '../ui';
import { colors, fonts } from '../theme';

/**
 * The parent pins where their child's lessons happen.
 *
 * Two ways in, deliberately (product decision, 2026-09):
 *
 *   * **Use my current location** — one tap, needs no API key, and is right
 *     whenever the parent is standing at home. This is the primary path.
 *   * **Drop it on a map** — because a parent setting this up on the bus would
 *     otherwise pin a bus. The map is the correction, not the shortcut.
 *
 * The map half needs a Google Maps SDK key on ANDROID ONLY; the GPS half needs
 * nothing, and iOS needs nothing either (see MapView below). So the map is
 * lazy-imported and its absence degrades to the GPS path with a note, rather
 * than taking the screen down — a parent must always be able to set a location,
 * key or no key.
 */

type MapModule = typeof import('expo-maps');

/**
 * Google's Android Maps SDK needs its own API key. Without one the native view
 * still mounts and renders a GREY RECTANGLE with an auth error in logcat — a
 * blank box that looks broken is worse than no map at all, so the map only
 * appears once a key is actually configured. Adding the key to app.json turns
 * it on; nothing else to remember.
 *
 * iOS is deliberately exempt: expo-maps renders APPLE Maps there
 * (`expo-module.config.json` lists only `MapsModule`/`AppleMapsModule` for
 * apple), which needs no Google key and no Google Cloud API at all.
 */
function mapsKeyConfigured(): boolean {
  const cfg = Constants.expoConfig as
    | { android?: { config?: { googleMaps?: { apiKey?: string } } } }
    | null
    | undefined;
  return !!cfg?.android?.config?.googleMaps?.apiKey;
}

/**
 * The platform's own map view.
 *
 * This MUST be picked per platform, not defaulted to `GoogleMaps.View`:
 * `expo-maps/build/google/GoogleMapsView.js` only calls `requireNativeView`
 * when `Platform.OS === 'android'`, and when its native component is missing it
 * `return null`s. So it does not crash on iOS — it renders NOTHING, leaving the
 * 240px container as an empty sand rectangle under the caption "tap the map to
 * drop a pin", with the honest "map isn't available" note suppressed because
 * `maps` itself is truthy. A silent dead box is exactly what the key gate above
 * exists to prevent, which is what makes this a bug rather than degradation.
 * `AppleMaps.View` is the iOS counterpart and takes the same
 * `cameraPosition` / `markers` / `onMapClick` props we use.
 */
function platformMapView(maps: MapModule | null) {
  if (!maps) return null;
  return Platform.OS === 'ios' ? maps.AppleMaps.View : maps.GoogleMaps.View;
}

interface Draft {
  latitude: number;
  longitude: number;
  /** Where the coordinate came from, so the copy can be honest about accuracy. */
  source: 'gps' | 'map' | 'existing';
  accuracyMetres: number | null;
}

/** Accra, so a first-time map opens over Ghana rather than the Atlantic. */
const FALLBACK_CENTRE = { latitude: 5.6037, longitude: -0.187 };

export function LessonLocationPicker({
  existing,
  saving,
  onSave,
  onCancel,
}: {
  existing: LessonLocationDto | null;
  saving?: boolean;
  onSave: (value: { latitude: number; longitude: number; label?: string }) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(
    existing
      ? {
          latitude: existing.latitude,
          longitude: existing.longitude,
          source: 'existing',
          accuracyMetres: null,
        }
      : null,
  );
  const [label, setLabel] = useState(existing?.label ?? '');
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [maps, setMaps] = useState<MapModule | null>(null);
  const [mapsChecked, setMapsChecked] = useState(false);

  // expo-maps has no web build and needs a Maps SDK key on Android, so it is
  // resolved at runtime and simply absent when unavailable.
  useEffect(() => {
    let live = true;
    if (Platform.OS === 'web' || (Platform.OS === 'android' && !mapsKeyConfigured())) {
      setMapsChecked(true);
      return;
    }
    void import('expo-maps')
      .then((m) => {
        if (live) setMaps(m);
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) setMapsChecked(true);
      });
    return () => {
      live = false;
    };
  }, []);

  async function useCurrent() {
    setLocating(true);
    setProblem(null);
    const res = await getCurrentFix();
    setLocating(false);
    if (!res.ok) {
      setProblem(
        res.reason === 'denied'
          ? 'Sua needs location permission to read where you are. You can still drop the pin on the map.'
          : res.reason === 'unavailable'
            ? 'This device cannot read its location. Drop the pin on the map instead.'
            : 'Could not get a fix. Try again outdoors, or drop the pin on the map.',
      );
      return;
    }
    applyFix(res.fix);
  }

  function applyFix(fix: Fix) {
    setDraft({ ...fix, source: 'gps' });
    if (!isPreciseEnough(fix)) {
      setProblem(
        `That fix is only accurate to about ${Math.round(fix.accuracyMetres ?? 0)}m. Nudge the pin on the map so your tutor reaches the right gate.`,
      );
    }
  }

  const Map = platformMapView(maps);
  const centre = draft ?? FALLBACK_CENTRE;
  const canSave = draft !== null && isPlausibleCoordinate(draft.latitude, draft.longitude);

  return (
    <View style={{ gap: 14 }}>
      <SectionTitle>Where do lessons happen?</SectionTitle>
      <Muted>
        Your tutor sees this only after Sua confirms the arrangement, and only
        while it is running. It is never shown in search.
      </Muted>

      <Button
        title={locating ? 'Finding you…' : 'Use my current location'}
        icon="crosshairs-gps"
        primary
        disabled={locating || saving}
        onPress={() => {
          void useCurrent();
        }}
      />

      {Map ? (
        <View style={{ gap: 6 }}>
          <Muted>{draft ? 'Tap the map to move the pin.' : 'Or tap the map to drop a pin.'}</Muted>
          <View style={{ height: 240, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.sand }}>
            <Map
              style={{ flex: 1 }}
              cameraPosition={{ coordinates: centre, zoom: 16 }}
              markers={draft ? [{ coordinates: { latitude: draft.latitude, longitude: draft.longitude } }] : []}
              onMapClick={(e) => {
                const { latitude, longitude } = e.coordinates;
                if (latitude === undefined || longitude === undefined) return;
                setProblem(null);
                setDraft({ latitude, longitude, source: 'map', accuracyMetres: null });
              }}
            />
          </View>
        </View>
      ) : mapsChecked ? (
        <Muted>
          The map isn’t available here — use the button above while you are at
          the lesson address, and add a note below for the last few metres.
        </Muted>
      ) : null}

      {problem ? <AlertNote tone="warn">{problem}</AlertNote> : null}

      {draft ? (
        <View style={{ gap: 2 }}>
          <Text style={{ fontFamily: fonts.displaySemi, color: colors.ink, fontSize: 14 }}>
            Pin set
          </Text>
          <Muted>
            {draft.latitude.toFixed(5)}, {draft.longitude.toFixed(5)}
          </Muted>
        </View>
      ) : null}

      <Field
        label="Directions for the last few metres (optional)"
        value={label}
        onChangeText={setLabel}
        placeholder="Blue gate, opposite the Shell station"
      />

      <Button
        title={saving ? 'Saving…' : 'Save location'}
        primary
        icon="content-save-outline"
        disabled={!canSave || saving}
        onPress={() => {
          if (!draft) return;
          onSave({
            latitude: draft.latitude,
            longitude: draft.longitude,
            label: label.trim() || undefined,
          });
        }}
      />
      {onCancel ? <Button title="Cancel" onPress={onCancel} disabled={saving} /> : null}
    </View>
  );
}
