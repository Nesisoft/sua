import { StyleSheet } from 'react-native';
import type { AuthApp } from '@sua/shared';

/**
 * Sua design system — from the UI/UX prototype (docs/Sua Prototype.html).
 * A warm, earthy palette: green brand + gold accent on cream/sand surfaces,
 * with Bricolage Grotesque (display) + Hanken Grotesk (body). The apps load the
 * fonts under these family names at startup.
 */
export const colors = {
  // surfaces
  bg: '#F2EEE4', // warm cream page background
  sand: '#ECE7DC', // secondary sand surface
  card: '#FFFFFF',
  cardAlt: '#F0F5F2', // pale mint surface
  border: '#E0DACA', // sand border
  // ink / text
  ink: '#16241D', // near-black green
  inkSoft: '#46514A', // slate green
  // muted was #6B7A70 (3.90:1 on bg — below AA for text); now the site's value,
  // ≥ 4.5:1 on bg, sand and card. Guarded by theme/contrast.test.ts.
  muted: '#5B6B63', // sage
  // faint is NOT a text colour (2.82:1 on bg): only icons, control outlines and
  // disabled states. Text that should recede uses `muted`.
  faint: '#8A9087',
  // brand green
  brand: '#0F6B4F',
  brandDark: '#0B5740', // pressed / hover
  brandSoft: '#E9F2ED', // pale mint tint
  brandInk: '#FFFFFF',
  // accent — the ONE token that differs per app (see APP_ACCENTS below).
  // These defaults are Sua Teacher's gold; applyAppTheme() swaps them for the
  // Parent app's coral at startup.
  accent: '#E0A33B',
  accentDark: '#7E6230', // text on accentSoft (was #9A7A3C, 3.58:1)
  accentSoft: '#FBF1DC',
  accentInk: '#3A2C08', // text/icon ON a solid accent fill
  accentBorder: '#F1DFB0', // hairline on an accentSoft surface
  // Star ratings are a universal signal, not brand accent — always gold, in
  // both apps, so a coral-accented Parent app doesn't get coral stars.
  rating: '#E0A33B',
  // status
  danger: '#B42318',
  dangerSoft: '#FBEAE6',
  warn: '#9A5008', // was #B25E09 (4.03:1 on bg)
  ok: '#0F6B4F',
};

export const fonts = {
  display: 'Bricolage-Bold',
  displaySemi: 'Bricolage-Semibold',
  body: 'Hanken-Regular',
  medium: 'Hanken-Medium',
  semibold: 'Hanken-Semibold',
  bold: 'Hanken-Bold',
};

/** Font assets the apps must register under the names above (via useFonts). */
export const FONT_FAMILY_NAMES = { ...fonts } as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = { sm: 12, md: 16, lg: 20, pill: 999 };

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { padding: spacing.lg, gap: spacing.md },
  header: {
    backgroundColor: colors.brand,
    paddingTop: 56,
    paddingBottom: spacing.lg,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: { color: colors.brandInk, fontSize: 18, fontFamily: fonts.displaySemi },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
    shadowColor: '#16241D',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  h1: { fontSize: 26, fontFamily: fonts.display, color: colors.ink, letterSpacing: -0.5 },
  h2: { fontSize: 19, fontFamily: fonts.displaySemi, color: colors.ink, letterSpacing: -0.3 },
  h3: { fontSize: 15, fontFamily: fonts.semibold, color: colors.ink },
  label: { fontSize: 13, fontFamily: fonts.medium, color: colors.muted, marginBottom: spacing.xs },
  body: { fontSize: 15, fontFamily: fonts.body, color: colors.ink },
  muted: { color: colors.muted, fontSize: 13, fontFamily: fonts.body },
  error: { color: colors.danger, fontSize: 13, fontFamily: fonts.medium },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    fontSize: 15,
    fontFamily: fonts.body,
    backgroundColor: '#fff',
    color: colors.ink,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  btn: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingVertical: 14,
    paddingHorizontal: spacing.lg,
    backgroundColor: '#fff',
  },
  btnPrimary: { backgroundColor: colors.brand, borderColor: colors.brand },
  btnText: { color: colors.ink, fontFamily: fonts.semibold, textAlign: 'center' },
  btnTextPrimary: { color: colors.brandInk, fontFamily: fonts.semibold, textAlign: 'center' },
  btnDisabled: { opacity: 0.5 },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingVertical: 7,
    paddingHorizontal: spacing.md,
    backgroundColor: '#fff',
  },
  chipActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { color: colors.inkSoft, fontSize: 13, fontFamily: fonts.medium },
  chipTextActive: { color: colors.brandInk, fontSize: 13, fontFamily: fonts.medium },
  checkItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: radius.pill,
    paddingVertical: 4,
    paddingHorizontal: 11,
  },
  badgeText: { fontSize: 12, fontFamily: fonts.semibold },
});

import { APP_ACCENTS as APP_ACCENTS_DATA } from './app-accent';

export { APP_ACCENTS, type AccentTokens } from './app-accent';

/**
 * Install an app's accent. Call ONCE, before the first render — `createRuntime`
 * does it, and that runs at module load in each app's src/runtime.ts.
 *
 * This mutates the exported `colors` object rather than threading a theme through
 * context, because `colors` is consumed by ~100 static `colors.x` reads across
 * both apps and the accent is a build-time constant per app (they ship as
 * separate binaries).
 *
 * The catch, and it has bitten once: this only reaches colours read at RENDER
 * time. Anything that copies an accent token into a module-scope constant
 * captures the default gold instead — see getPaperTheme() and tileBg()/tileFg()
 * for the lazy shape to follow, and theme/app-accent.test.ts for the guard that
 * fails the build if a new one appears.
 */
export function applyAppTheme(app: AuthApp): void {
  Object.assign(colors, APP_ACCENTS_DATA[app]);
}
