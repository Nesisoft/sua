import { readFileSync, readdirSync, statSync } from 'fs';
import { join, resolve } from 'path';

/**
 * `docs/SUA-API-REFERENCE.md` is what an integrator trusts, and it had drifted to
 * documenting 130 of 187 routes — a third of the API missing, with nothing able
 * to notice, because an incomplete document cannot fail. Same shape as the
 * scheduler-jobs list: a hand-maintained copy of something the source knows.
 *
 * So the source is the source. This diffs the reference's `#### \`VERB\` /path`
 * headings against the decorators, IN BOTH DIRECTIONS — an undocumented route
 * and a documented route that no longer exists are both build failures.
 *
 * It reads the decorators as text rather than importing the controllers: this
 * must stay a fast unit test with no Nest context, and it must keep working if a
 * controller cannot be constructed.
 */
const SRC = resolve(__dirname);
const DOC = resolve(__dirname, '../../docs/SUA-API-REFERENCE.md');

const CONTROLLER = /@Controller\(\s*(?:'([^']*)'|"([^"]*)")?\s*\)/g;
const ROUTE = /@(Get|Post|Put|Patch|Delete)\(\s*(?:'([^']*)'|"([^"]*)")?\s*\)/g;
const HEADING = /^#### `(GET|POST|PUT|PATCH|DELETE)` (\S+)$/gm;

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return controllerFiles(full);
    return name.endsWith('.controller.ts') ? [full] : [];
  });
}

/** Every route the source declares, as `VERB /path`. */
function declaredRoutes(): string[] {
  const routes: string[] = [];
  for (const file of controllerFiles(SRC)) {
    const src = readFileSync(file, 'utf8');
    // Split at each @Controller so a file declaring SEVERAL controllers
    // attributes each method to the right prefix (six files do).
    const marks = [...src.matchAll(CONTROLLER)];
    for (let i = 0; i < marks.length; i++) {
      const prefix = (marks[i][1] ?? marks[i][2] ?? '').replace(/^\/|\/$/g, '');
      const chunk = src.slice(marks[i].index, marks[i + 1]?.index ?? src.length);
      for (const m of chunk.matchAll(ROUTE)) {
        const sub = (m[2] ?? m[3] ?? '').replace(/^\/|\/$/g, '');
        routes.push(`${m[1].toUpperCase()} /${[prefix, sub].filter(Boolean).join('/')}`);
      }
    }
  }
  return routes;
}

function documentedRoutes(): string[] {
  const doc = readFileSync(DOC, 'utf8');
  return [...doc.matchAll(HEADING)].map((m) => `${m[1]} ${m[2]}`);
}

describe('SUA-API-REFERENCE.md', () => {
  const declared = declaredRoutes();
  const documented = documentedRoutes();

  it('documents every route the controllers declare', () => {
    const missing = declared.filter((r) => !documented.includes(r)).sort();
    expect(missing).toEqual([]);
  });

  it('documents no route that no longer exists', () => {
    const ghosts = documented.filter((r) => !declared.includes(r)).sort();
    expect(ghosts).toEqual([]);
  });

  it('declares no route twice', () => {
    const dupes = declared.filter((r, i) => declared.indexOf(r) !== i);
    expect(dupes).toEqual([]);
  });

  it('states the right per-audience counts in its Contents list', () => {
    // These were hand-maintained too, and every one of them was wrong. A count a
    // reader uses to decide whether to keep scrolling is worth pinning.
    const doc = readFileSync(DOC, 'utf8');
    const contents = doc.slice(doc.indexOf('## Contents'), doc.indexOf('## Public'));
    const claimed = [...contents.matchAll(/^- \[([^\]]+)\]\(#[^)]+\) — (\d+) endpoints$/gm)];
    expect(claimed.length).toBeGreaterThan(0);

    // Section boundaries are the `## ` headings the Contents list links to.
    const starts = claimed.map((m) => {
      const heading = `\n## ${m[1]}\n`;
      const at = doc.indexOf(heading);
      expect(at).toBeGreaterThan(-1);
      return { title: m[1], claimed: Number(m[2]), at };
    });
    const actual = starts.map((sec, i) => ({
      title: sec.title,
      claimed: sec.claimed,
      actual: (doc.slice(sec.at, starts[i + 1]?.at ?? doc.length).match(/^#### `/gm) ?? []).length,
    }));
    expect(actual.filter((a) => a.claimed !== a.actual)).toEqual([]);
    expect(actual.reduce((n, a) => n + a.actual, 0)).toBe(declared.length);
  });

  it('states the right totals in its own header and footer', () => {
    const doc = readFileSync(DOC, 'utf8');
    const controllers = controllerFiles(SRC).reduce(
      (n, f) => n + [...readFileSync(f, 'utf8').matchAll(CONTROLLER)].length,
      0,
    );
    // A stale count is the cheapest possible lie about a reference document.
    // Check EVERY occurrence, not just that one is right: the header and the
    // footer both carry the total, and asserting `toContain` let the footer rot
    // to a different number for months while the test stayed green.
    const stated = [...doc.matchAll(/\*\*(\d+) endpoints across (\d+) controllers\.?\*\*/g)];
    expect(stated.length).toBeGreaterThanOrEqual(2); // header + footer
    for (const m of stated) {
      expect([Number(m[1]), Number(m[2])]).toEqual([declared.length, controllers]);
    }
  });
});
