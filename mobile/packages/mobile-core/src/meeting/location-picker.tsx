import { useEffect, useRef, useState } from 'react';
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
 *   * **Move the map under a fixed centre pin** — the Uber/Bolt gesture. A
 *     tutor reported being taken to the right building but the wrong side of
 *     the house, and a coordinate that is 20m out is exactly what a tap-to-drop
 *     pin on a small phone map produces. Dragging the map under a stationary
 *     crosshair is far more precise than trying to hit a 12px target.
 *
 * Why the centre pin rather than a tappable marker: the finger never covers the
 * point being chosen, and the whole map surface becomes the control instead of
 * one small target.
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
function platformMapView(maps: MapModule | null): CentrePinMap | null {
  if (!maps) return null;
  return (
    Platform.OS === 'ios' ? maps.AppleMaps.View : maps.GoogleMaps.View
  ) as unknown as CentrePinMap;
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

/** Height of the centre-pin glyph, in px. Also its vertical offset — see the overlay. */
const PIN_HEIGHT = 22;

/**
 * The imperative slice of expo-maps we use.
 *
 * Typed structurally rather than imported: `GoogleMapsViewType` and
 * `AppleMapsViewType` are distinct types with the same `setCameraPosition`, and
 * the module itself is lazy-imported so its types are not available at the ref's
 * declaration site.
 */
type MapHandle = {
  setCameraPosition?: (config?: {
    coordinates: { latitude: number; longitude: number };
    zoom?: number;
  }) => void;
};

/**
 * The map view as THIS screen uses it.
 *
 * `AppleMaps.View` and `GoogleMaps.View` are separate types, so a variable that
 * may hold either lands on their INTERSECTION — which nothing can satisfy, and
 * in particular no ref can be assigned to. Both genuinely accept these props and
 * both genuinely expose `setCameraPosition` (verified in expo-maps' own types
 * and in the Kotlin/Swift sources), so the cast below narrows to the shared
 * surface we actually call rather than papering over a difference.
 */
type CentrePinMap = React.ComponentType<{
  ref?: React.Ref<MapHandle>;
  style?: { flex?: number };
  cameraPosition?: { coordinates: { latitude: number; longitude: number }; zoom?: number };
  onCameraMove?: (e: { coordinates: { latitude?: number; longitude?: number } }) => void;
}>;

export function LessonLocationPicker({
  existing,
  saving,
  onSave,
  onCancel,
  title = 'Where do lessons happen?',
  intro = 'Your tutor sees this only after Sua confirms the arrangement, and only while it is running. It is never shown in search.',
  labelPrompt = 'Directions for the last few metres (optional)',
  labelPlaceholder = 'Blue gate, opposite the Shell station',
  saveTitle = 'Save location',
  savingTitle = 'Saving…',
}: {
  existing: LessonLocationDto | null;
  saving?: boolean;
  onSave: (value: { latitude: number; longitude: number; label?: string }) => void;
  onCancel?: () => void;
  /**
   * Copy overrides so the TUTOR can reuse this to propose a correction. The
   * gesture and the accuracy rules are identical — only the words and what
   * happens on submit differ — so the two must not be separate components that
   * drift apart on the thing that actually matters, the coordinate.
   */
  title?: string;
  intro?: string;
  labelPrompt?: string;
  labelPlaceholder?: string;
  saveTitle?: string;
  savingTitle?: string;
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
  const mapRef = useRef<MapHandle | null>(null);
  /*
   * `onCameraMove` runs once on mount with the starting viewport. That is the
   * library telling us where it opened, not the user choosing anywhere, and it
   * must not create a draft. A ref, not state: it is read inside the callback
   * and changing it must not re-render.
   */
  const mountEchoConsumed = useRef(false);
  /*
   * Fixed for the life of the component. Feeding the live centre back into
   * `cameraPosition` recreates the Android camera state every frame; the ref
   * moves the camera instead.
   */
  const [initialCamera] = useState(() => ({
    coordinates: existing
      ? { latitude: existing.latitude, longitude: existing.longitude }
      : FALLBACK_CENTRE,
    /*
     * Zoom is the whole accuracy story, so it is chosen per case rather than
     * left at a default. At Accra's latitude zoom 16 is ~2.4m per pixel, so a
     * 240dp map showed ~570m of ground — at which a house is a few pixels wide
     * and no amount of care picks the right gate. That is the mechanical cause
     * of the "right building, wrong side of the house" report.
     *
     * Refining an EXISTING pin opens at 18 (~0.6m/px): the street is already
     * on screen and the job is metres. Starting from the Accra fallback opens
     * at 17 — 18 would show one junction and leave the user lost.
     */
    zoom: existing ? 18 : 17,
  }));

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
    /*
     * Carry the map to the fix. Without this the centre pin would still be
     * sitting over Accra while the readout claimed the user's street — the pin
     * and the saved coordinate must never disagree, since the pin is the whole
     * interface.
     */
    mapRef.current?.setCameraPosition?.({
      coordinates: { latitude: fix.latitude, longitude: fix.longitude },
      zoom: 18,
    });
    if (!isPreciseEnough(fix)) {
      setProblem(
        `That fix is only accurate to about ${Math.round(fix.accuracyMetres ?? 0)}m. Nudge the pin on the map so your tutor reaches the right gate.`,
      );
    }
  }

  const Map = platformMapView(maps);
  const canSave = draft !== null && isPlausibleCoordinate(draft.latitude, draft.longitude);

  return (
    <View style={{ gap: 14 }}>
      <SectionTitle>{title}</SectionTitle>
      <Muted>{intro}</Muted>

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
          <Muted>Drag the map to put the pin exactly on the gate you want.</Muted>
          <View style={{ height: 240, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.sand }}>
            <Map
              ref={mapRef}
              style={{ flex: 1 }}
              /*
               * INITIAL camera only, and it must never be re-fed from the live
               * centre. expo-maps' Android view does
               * `remember(cameraPosition) { CameraPositionState(...) }`, so a
               * changing prop recreates the camera state on every frame and the
               * map fights the user's finger. Programmatic moves go through the
               * `setCameraPosition` ref instead (see applyFix).
               */
              cameraPosition={initialCamera}
              /*
               * No markers: the pin is the fixed overlay below, so what the user
               * aims with and what we read are the same point by construction —
               * no projection maths, nothing to drift.
               */
              onCameraMove={(e) => {
                const { latitude, longitude } = e.coordinates;
                if (latitude === undefined || longitude === undefined) return;
                /*
                 * The library fires this once on mount with the starting
                 * viewport. Treating that as a choice would let someone open
                 * the picker over the Accra fallback and hit Save without ever
                 * touching the map — saving a stranger's directions to the
                 * middle of the city. Only movement after mount is intent.
                 */
                if (!mountEchoConsumed.current) {
                  mountEchoConsumed.current = true;
                  return;
                }
                setProblem(null);
                setDraft({ latitude, longitude, source: 'map', accuracyMetres: null });
              }}
            />
            {/*
              The pin, dead centre and immovable. `pointerEvents: none` is
              load-bearing: it must never swallow the pan gesture it sits on.
              Offset by half its height so the POINT is at the centre, not the
              middle of the glyph — an 18px error is the very mistake this
              screen exists to fix.
            */}
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: 0,
                bottom: 0,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <View style={{ alignItems: 'center', marginBottom: PIN_HEIGHT }}>
                <Text style={{ fontSize: PIN_HEIGHT, lineHeight: PIN_HEIGHT, color: colors.brand }}>
                  {'\u25BC'}
                </Text>
              </View>
            </View>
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
        label={labelPrompt}
        value={label}
        onChangeText={setLabel}
        placeholder={labelPlaceholder}
      />

      <Button
        title={saving ? savingTitle : saveTitle}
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
