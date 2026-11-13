import { renderPolicyPage } from './policy-page';

/**
 * The renderer itself is tested where it lives, in `@sua/shared` — it is shared
 * with the public site, so one source and one test suite. What is API-specific
 * is the page shell around it.
 */
describe('policy page shell', () => {
  it('escapes the title and version in the page shell', () => {
    const page = renderPolicyPage(
      {
        type: 'terms',
        title: 'T<x>',
        version: '1"1',
        body: '# hi',
        current: true,
        currentVersion: '1"1',
        previousVersions: [],
      },
      [{ type: 'terms', title: 'T<x>', version: '1"1', previousVersions: [] }],
    );
    expect(page).not.toContain('<x>');
    expect(page).toContain('&lt;x&gt;');
  }, 2000);

  const doc = (over: Partial<Parameters<typeof renderPolicyPage>[0] & object> = {}) => ({
    type: 'privacy' as const,
    title: 'Privacy Policy',
    version: '2026-09-10',
    body: '# Sua Privacy Policy',
    current: true,
    currentVersion: '2026-09-10',
    previousVersions: ['2026-01-01'],
    ...over,
  });

  it('says plainly when the text shown has been replaced, and links to the current one', () => {
    const page = renderPolicyPage(doc({ version: '2026-01-01', current: false }), []);
    expect(page).toContain('This is an earlier version (2026-01-01)');
    expect(page).toContain('replaced by version 2026-09-10');
    expect(page).toContain('href="/legal/privacy"');
    // ...and does not ALSO carry the line a current document carries.
    expect(page).not.toMatch(/<p class="version">Version 2026-01-01<\/p>/);
  }, 2000);

  it('lists the earlier versions on the current page', () => {
    const page = renderPolicyPage(doc(), []);
    expect(page).toContain('href="/legal/privacy?version=2026-01-01"');
    expect(page).not.toContain('earlier version (');
  }, 2000);

  it('shows no version list when there is nothing earlier', () => {
    expect(renderPolicyPage(doc({ previousVersions: [] }), [])).not.toContain('Other versions');
  }, 2000);
});
