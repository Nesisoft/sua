import { renderPolicyPage } from './policy-page';

/**
 * The renderer itself is tested where it lives, in `@sua/shared` — it is shared
 * with the public site, so one source and one test suite. What is API-specific
 * is the page shell around it.
 */
describe('policy page shell', () => {
  it('escapes the title and version in the page shell', () => {
    const page = renderPolicyPage(
      { type: 'terms', title: 'T<x>', version: '1"1', body: '# hi' },
      [{ type: 'terms', title: 'T<x>', version: '1"1' }],
    );
    expect(page).not.toContain('<x>');
    expect(page).toContain('&lt;x&gt;');
  }, 2000);
});
