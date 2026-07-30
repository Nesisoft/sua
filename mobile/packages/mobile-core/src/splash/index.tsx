import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import { colors, fonts } from '../theme';

/**
 * The splash background. This is the ARTWORK's green (deeper than the theme's
 * `colors.brand` #0F6B4F) so the icon plate blends seamlessly.
 *
 * ⚠️ Must stay identical to `backgroundColor` in each app.json's expo-splash-screen
 * plugin config — any mismatch shows as a flicker when the native splash hands over.
 */
export const SPLASH_BACKGROUND = '#08654b';

/**
 * The branded launch screen — the second half of a two-layer splash.
 *
 * The NATIVE splash (configured via the expo-splash-screen plugin) can only draw a
 * centred icon on a background colour: neither Android 12+ nor iOS allows extra
 * elements like a bottom attribution. So the native layer shows the mark on brand
 * green, then this component takes over with the identical mark on the identical
 * green — plus the "from Nesisoft" endorsement — while the app hydrates. Because
 * both layers match, it reads as one continuous screen.
 *
 * Pass the app's own `splash-icon.png` as `mark` so the handover is seamless
 * (Teacher shows the book mark, Parent the "Sua" wordmark).
 */
export function BrandedSplash({
  mark,
  markWidth = 148,
}: {
  mark: ImageSourcePropType;
  /** Should match the native splash's `imageWidth` so the mark doesn't jump. */
  markWidth?: number;
}) {
  return (
    <View style={s.root}>
      <View style={s.center}>
        <Image source={mark} style={{ width: markWidth, height: markWidth }} resizeMode="contain" />
      </View>
      <View style={s.footer}>
        <Text style={s.from}>from</Text>
        <View style={s.brandRow}>
          {/* eslint-disable-next-line @typescript-eslint/no-require-imports */}
          <Image source={require('../../assets/nesisoft-mark.png')} style={s.nesisoftMark} resizeMode="contain" />
          <Text style={s.nesisoft}>Nesisoft</Text>
        </View>
      </View>
    </View>
  );
}

/**
 * Holds the branded splash on screen for a readable beat. Without this the screen
 * can flash for a few frames when hydration resolves instantly, which looks like a
 * glitch rather than branding. Returns true once `ms` has elapsed since mount.
 */
export function useMinDuration(ms = 1200): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setElapsed(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return elapsed;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: SPLASH_BACKGROUND },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  footer: { alignItems: 'center', paddingBottom: 56, gap: 6 },
  from: { fontFamily: fonts.body, fontSize: 13, color: 'rgba(255,255,255,0.55)' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nesisoftMark: { width: 22, height: 22 },
  nesisoft: { fontFamily: fonts.displaySemi, fontSize: 19, color: colors.brandInk, letterSpacing: -0.2 },
});
