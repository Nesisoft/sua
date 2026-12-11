import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { APP_ACCENTS } from './app-accent';
import { colors } from './index';

// theme/index.ts builds its shared styles with StyleSheet.create; that is the only
// react-native it touches, and this suite (node, no RN transform) needs only `colors`.
jest.mock('react-native', () => ({ StyleSheet: { create: <T>(s: T) => s } }));

/**
 * WCAG 2.1 AA for the tokens that carry text (design-system/sua/MASTER.md §3.4).
 * Normal-size text needs 4.5:1 against the surface it sits on. These pairs failed
 * before 2026-12 (muted on cream 3.90, warn on cream 4.03, the Tutor accentDark
 * on accentSoft 3.58), so a token edit that brings one back fails here.
 */

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const AA = 4.5;

describe('text contrast (WCAG AA)', () => {
  it('computes the WCAG ratio', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });

  const surfaces = {
    bg: colors.bg,
    sand: colors.sand,
    card: colors.card,
    brandSoft: colors.brandSoft,
  };
  const textTokens = ['ink', 'inkSoft', 'muted', 'brand', 'danger', 'warn'] as const;

  for (const token of textTokens) {
    for (const [name, surface] of Object.entries(surfaces)) {
      it(`${token} on ${name} ≥ ${AA}:1`, () => {
        expect(contrast(colors[token], surface)).toBeGreaterThanOrEqual(AA);
      });
    }
  }

  it('brandInk on brand, danger on dangerSoft', () => {
    expect(contrast(colors.brandInk, colors.brand)).toBeGreaterThanOrEqual(AA);
    expect(contrast(colors.danger, colors.dangerSoft)).toBeGreaterThanOrEqual(AA);
  });

  for (const app of ['teacher', 'parent'] as const) {
    const a = APP_ACCENTS[app];
    it(`${app}: accentInk on accent, accentDark / muted / warn on accentSoft`, () => {
      expect(contrast(a.accentInk, a.accent)).toBeGreaterThanOrEqual(AA);
      expect(contrast(a.accentDark, a.accentSoft)).toBeGreaterThanOrEqual(AA);
      expect(contrast(colors.muted, a.accentSoft)).toBeGreaterThanOrEqual(AA);
      expect(contrast(colors.warn, a.accentSoft)).toBeGreaterThanOrEqual(AA);
    });
  }

  it('faint really is too light for text (so the rule below matters)', () => {
    expect(contrast(colors.faint, colors.bg)).toBeLessThan(AA);
  });
});

/**
 * `faint` is for icons, control outlines and disabled states only. As text it
 * reaches 2.82:1 on cream. This scans both apps and the core for the three ways
 * it used to be applied to text: a `color:` style, an input placeholder, and the
 * inactive tab label. (An Icon's `color={…}` prop is not matched: that is not text.)
 */
const MOBILE_ROOT = join(__dirname, '..', '..', '..', '..');
const FAINT_AS_TEXT = [
  /\bcolor:\s*[^,}]*colors\.faint\b/,
  /placeholderTextColor=\{[^}]*colors\.faint\b/,
  /tabBarInactiveTintColor:\s*colors\.faint\b/,
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (entry === 'node_modules' || entry.startsWith('.')) return [];
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });
}

describe('faint is never a text colour', () => {
  it('is not used for text, placeholders or tab labels', () => {
    const offenders = ['apps', 'packages']
      .flatMap((d) => sourceFiles(join(MOBILE_ROOT, d)))
      .flatMap((file) =>
        readFileSync(file, 'utf8')
          .split('\n')
          .map((line, i) => ({ line, at: `${file.replace(MOBILE_ROOT, '')}:${i + 1}` }))
          .filter(({ line }) => FAINT_AS_TEXT.some((re) => re.test(line)))
          .map(({ at, line }) => `${at}  ${line.trim()}`),
      );
    expect(offenders).toEqual([]);
  });
});
