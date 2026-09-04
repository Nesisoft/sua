import { createElement } from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { MD3LightTheme, configureFonts, type MD3Theme } from 'react-native-paper';
import { colors, fonts } from './index';

/**
 * Sua's React Native Paper theme. Paper (Material Design 3) gives us accessible,
 * well-tested primitives — Button, TextInput, Snackbar (toast), Dialog (modal),
 * Banner (alert), Switch, Tooltip, HelperText — which we then dress in the Sua
 * brand: the warm cream/green/gold palette + Bricolage/Hanken type from the
 * prototype (docs/Sua Prototype.html). Component wrappers in ../ui pin the exact
 * radii/spacing so the Material defaults never leak through.
 */

// Every MD3 text variant renders in Hanken Grotesk by default; display copy opts
// into Bricolage explicitly at the component level (H1/H2, GreenHeader…).
const fontConfig = configureFonts({ config: { fontFamily: fonts.body } });

/**
 * Built LAZILY, not as a module-level const. The accent differs per app and is
 * installed by applyAppTheme() from createRuntime — but this module is pulled in
 * by the @sua/mobile-core barrel, which each app's _layout imports BEFORE its own
 * src/runtime. A const here would therefore snapshot the default (gold) accent
 * and the Parent app's Paper components would silently stay gold.
 */
let cached: MD3Theme | null = null;

export function getPaperTheme(): MD3Theme {
  if (!cached) cached = buildPaperTheme();
  return cached;
}

function buildPaperTheme(): MD3Theme {
  return {
  ...MD3LightTheme,
  roundness: 3, // 3 × 4 = 12 — matches radius.sm
  fonts: fontConfig,
  colors: {
    ...MD3LightTheme.colors,
    primary: colors.brand,
    onPrimary: colors.brandInk,
    primaryContainer: colors.brandSoft,
    onPrimaryContainer: colors.brandDark,
    secondary: colors.accent,
    onSecondary: colors.accentInk,
    secondaryContainer: colors.accentSoft,
    onSecondaryContainer: colors.accentDark,
    tertiary: colors.accent,
    background: colors.bg,
    onBackground: colors.ink,
    surface: colors.card,
    onSurface: colors.ink,
    surfaceVariant: colors.sand,
    onSurfaceVariant: colors.muted,
    surfaceDisabled: colors.sand,
    onSurfaceDisabled: colors.faint,
    outline: colors.border,
    outlineVariant: colors.border,
    error: colors.danger,
    onError: '#FFFFFF',
    errorContainer: colors.dangerSoft,
    onErrorContainer: colors.danger,
    inverseSurface: colors.ink,
    inverseOnSurface: colors.bg,
    elevation: {
      ...MD3LightTheme.colors.elevation,
      level0: 'transparent',
      level1: colors.card,
      level2: colors.card,
      level3: colors.card,
      level4: colors.card,
      level5: colors.card,
      },
    },
  };
}

/** Icon glyph name → Material Community icon element. */
export type IconName = keyof typeof MaterialCommunityIcons.glyphMap;

/**
 * Paper's `settings.icon` renderer. Backing Paper's icons with @expo/vector-icons
 * (bundled with Expo) means no native icon-font linking on device or web.
 */
export function suaPaperIcon(props: { name: string; color?: string; size: number }) {
  return createElement(MaterialCommunityIcons, {
    name: props.name as IconName,
    color: props.color ?? colors.ink,
    size: props.size,
  });
}
