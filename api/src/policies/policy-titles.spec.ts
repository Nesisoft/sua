import { readFileSync } from 'fs';
import { resolve } from 'path';
import { POLICY_TITLES, POLICY_TYPES, type PolicyType } from '@sua/shared';

/**
 * `POLICY_TITLES` labels the header of `/legal/:type` in both apps before the
 * document itself has loaded, so it is a second copy of something the documents
 * already state in their front matter.
 *
 * It replaced a two-branch ternary that rendered the Child Safety document under
 * the heading "Terms of Service" — the page lied about which document you were
 * reading, which on a consent surface is the one thing it must not do. The
 * exhaustive `Record` stops a new type shipping without a title; this stops a
 * title drifting from the text it names.
 */
const FILES: Record<PolicyType, string> = {
  terms: 'terms-of-service.md',
  privacy: 'privacy-policy.md',
  child_safety: 'child-safety-policy.md',
};

const frontMatterTitle = (file: string): string => {
  const raw = readFileSync(resolve(__dirname, '../../../docs/legal', file), 'utf8');
  const match = /^title:\s*(.+)$/m.exec(raw);
  if (!match) throw new Error(`${file} has no title in its front matter`);
  return match[1].trim();
};

describe('published policy titles', () => {
  it.each(POLICY_TYPES)('matches the document %s actually declares', (type) => {
    expect(POLICY_TITLES[type]).toBe(frontMatterTitle(FILES[type]));
  });

  it('covers every published type, with nothing left over', () => {
    expect(Object.keys(POLICY_TITLES).sort()).toEqual([...POLICY_TYPES].sort());
  });

  it('does not label two documents the same', () => {
    const titles = Object.values(POLICY_TITLES);
    expect(new Set(titles).size).toBe(titles.length);
  });
});
