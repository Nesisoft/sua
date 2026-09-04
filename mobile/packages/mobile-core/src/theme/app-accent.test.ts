import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { APP_ACCENTS } from './app-accent';

/**
 * The accent is the one token that differs per app, and applyAppTheme() installs
 * it by mutating the shared `colors` object at startup. That works only for
 * colours read at RENDER time — anything that copies an accent token into a
 * module-scope constant (a `StyleSheet.create`, a `Record<Tone, string>` lookup
 * table) captures whatever `colors.accent` was at import time, which is the
 * default gold. The Parent app then silently renders gold in that one place.
 *
 * That bug shipped once and was only caught by sampling rendered pixels, so this
 * guards the shape of the source instead: no top-level declaration may read an
 * accent token. Move it into the component, or behind a function called at
 * render (see tileBg/tileFg and getPaperTheme).
 */

const SRC = join(__dirname, '..');
const ACCENT_TOKEN = /colors\.(accent|accentDark|accentSoft|accentInk|accentBorder)\b/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });
}

/**
 * Lines at the top level of the module — i.e. reachable while the module is being
 * evaluated. A `const` inside a function body is indented past column 0 by the
 * repo's formatting, so tracking brace depth from column-0 declarations is enough
 * to tell "runs at import" from "runs at render".
 */
function moduleScopeAccentReads(file: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let inTopLevelDecl = false;
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      const isDecl = /^(export\s+)?(const|let|var)\s/.test(line);
      if (depth === 0 && isDecl) inTopLevelDecl = true;
      // A top-level `const x = () => {` / `function` body is render-time, not import-time.
      const isCallable = /=>|\bfunction\b/.test(line);
      if (inTopLevelDecl && !isCallable && ACCENT_TOKEN.test(line)) {
        out.push(`${file.replace(SRC, '')}:${i + 1}  ${line.trim()}`);
      }
      depth += (line.match(/[{[(]/g) ?? []).length - (line.match(/[}\])]/g) ?? []).length;
      if (depth <= 0) {
        depth = 0;
        inTopLevelDecl = false;
      }
    });
  return out;
}

describe('per-app accent', () => {
  it('is not captured by any module-scope declaration', () => {
    const offenders = sourceFiles(SRC).flatMap(moduleScopeAccentReads);
    expect(offenders).toEqual([]);
  });

  it('gives every app a full, distinct-per-audience token set', () => {
    const keys = ['accent', 'accentDark', 'accentSoft', 'accentInk', 'accentBorder'];
    for (const [app, set] of Object.entries(APP_ACCENTS)) {
      expect(Object.keys(set).sort()).toEqual([...keys].sort());
      for (const k of keys) expect(set[k as keyof typeof set]).toMatch(/^#[0-9A-F]{6}$/);
      expect(app).toBeTruthy();
    }
    // The two mobile audiences must actually look different.
    expect(APP_ACCENTS.parent.accent).not.toBe(APP_ACCENTS.teacher.accent);
  });
});
