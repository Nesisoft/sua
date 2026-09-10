/**
 * Reading the device's position, behind an interface — the same shape as the
 * `DocumentUploader` / `OtpSender` / `PushSender` adapters elsewhere.
 *
 * `expo-location` is imported LAZILY. A static import pulls a native module into
 * every route expo-router eagerly loads, and one throwing import takes down the
 * whole app (that is exactly what `expo-notifications` did in Expo Go). Deferring
 * it to call time keeps the module graph clean and lets a device without the
 * module degrade to the map picker instead of crashing.
 *
 * Nothing here is stored. The coordinate is handed straight to the caller, who
 * shows it to the parent for confirmation before it is ever sent — a GPS fix is
 * a suggestion, not an answer, and a parent reading it in a taxi must be able to
 * correct it.
 */
import { isPlausibleCoordinate } from '@sua/shared';

export interface Fix {
  latitude: number;
  longitude: number;
  /** Radius of uncertainty in metres, when the device reports one. */
  accuracyMetres: number | null;
}

export type FixResult =
  | { ok: true; fix: Fix }
  | { ok: false; reason: 'denied' | 'unavailable' | 'no_fix' };

/**
 * A fix good enough to send a stranger to a door. A 2km-radius cell-tower fix
 * would put a tutor in the wrong neighbourhood while looking perfectly
 * confident on a map, so it is refused rather than shown.
 */
export const ACCEPTABLE_ACCURACY_METRES = 200;

export async function getCurrentFix(): Promise<FixResult> {
  let Location: typeof import('expo-location');
  try {
    Location = await import('expo-location');
  } catch {
    return { ok: false, reason: 'unavailable' };
  }

  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return { ok: false, reason: 'denied' };

    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    });
    const { latitude, longitude, accuracy } = pos.coords;
    // A device that never got a fix reports 0,0 — which is in the Gulf of
    // Guinea and looks entirely plausible on a map of Ghana.
    if (!isPlausibleCoordinate(latitude, longitude)) {
      return { ok: false, reason: 'no_fix' };
    }
    return {
      ok: true,
      fix: { latitude, longitude, accuracyMetres: accuracy ?? null },
    };
  } catch {
    return { ok: false, reason: 'no_fix' };
  }
}

/** Whether a fix is precise enough to be worth saving without a manual nudge. */
export function isPreciseEnough(fix: Fix): boolean {
  return fix.accuracyMetres === null || fix.accuracyMetres <= ACCEPTABLE_ACCURACY_METRES;
}
