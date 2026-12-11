import type { AuthApp } from '@sua/shared';

/**
 * Per-app accent. Both apps share one design system — the green/cream surfaces,
 * the type, the whole UI kit — and differ by exactly this: the accent already
 * implied by their icons (Teacher = the artwork's gold, Parent = its coral).
 *
 * The coral is DEEPER than the icon's brand coral (#FD6343): `accent` carries
 * white label text on buttons, and #FD6343 only reaches 2.98:1 against white.
 * #C85126 reaches 4.51:1. The bright coral stays in the icon artwork, where it
 * is decorative and carries no text.
 */
export const APP_ACCENTS = {
  teacher: {
    accent: '#E0A33B',
    accentDark: '#7E6230', // 5.09:1 on accentSoft (the old #9A7A3C was 3.58:1)
    accentSoft: '#FBF1DC',
    accentInk: '#3A2C08', // dark brown reads better than white on gold
    accentBorder: '#F1DFB0',
  },
  parent: {
    accent: '#C85126',
    accentDark: '#9E3F1C', // 5.75:1 on accentSoft
    accentSoft: '#FDECE4',
    accentInk: '#FFFFFF', // 4.51:1 on accent
    accentBorder: '#F5C9B6',
  },
  // The operations console is React + shadcn/ui and does not use this palette;
  // it is present so the map stays total over AuthApp.
  admin: {
    accent: '#E0A33B',
    accentDark: '#7E6230',
    accentSoft: '#FBF1DC',
    accentInk: '#3A2C08',
    accentBorder: '#F1DFB0',
  },
} as const satisfies Record<AuthApp, Record<string, string>>;

/** The accent token names an app may override. */
export type AccentTokens = keyof (typeof APP_ACCENTS)['parent'];
