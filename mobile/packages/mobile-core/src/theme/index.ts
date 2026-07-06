import { StyleSheet } from 'react-native';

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
  muted: '#6B7A70', // sage
  faint: '#8A9087',
  // brand green
  brand: '#0F6B4F',
  brandDark: '#0B5740', // pressed / hover
  brandSoft: '#E9F2ED', // pale mint tint
  brandInk: '#FFFFFF',
  // gold accent
  accent: '#E0A33B',
  accentDark: '#9A7A3C',
  accentSoft: '#FBF1DC',
  // status
  danger: '#B42318',
  dangerSoft: '#FBEAE6',
  warn: '#B25E09',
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
  btnAccent: { backgroundColor: colors.accent, borderColor: colors.accent },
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
