import type { SupportChannelsDto } from '@sua/shared';
import { renderHelpPage } from './help-page';

const NONE: SupportChannelsDto = {
  phoneE164: null,
  whatsappE164: null,
  email: null,
  hours: null,
  available: false,
};

describe('renderHelpPage', () => {
  it('offers every configured channel as a working link', () => {
    const html = renderHelpPage({
      phoneE164: '+233302000000',
      whatsappE164: '+233244556677',
      email: 'help@example.com',
      hours: 'Mon–Fri, 8am–6pm GMT',
      available: true,
    });
    expect(html).toContain('https://wa.me/233244556677');
    expect(html).toContain('tel:+233302000000');
    expect(html).toContain('mailto:help@example.com');
    expect(html).toContain('Mon–Fri, 8am–6pm GMT');
  });

  it('offers only what is configured — a half-set deployment is normal', () => {
    const html = renderHelpPage({ ...NONE, email: 'help@example.com', available: true });
    expect(html).toContain('mailto:help@example.com');
    expect(html).not.toMatch(/tel:/);
    expect(html).not.toMatch(/wa\.me/);
  });

  it('says so plainly when nothing is published, and invents nothing', () => {
    const html = renderHelpPage(NONE);
    expect(html).toContain('still setting up');
    expect(html).not.toMatch(/tel:|mailto:|wa\.me/);
  });

  it('is still useful with no channel — it routes into what the app can do', () => {
    // The page's value is not only the phone number: most people arriving here
    // can resolve their own problem if told where the control is.
    const html = renderHelpPage(NONE);
    expect(html).toContain('Report a concern');
    expect(html).toContain('Report a problem');
    expect(html).toContain('Privacy (Act 843)');
  });

  it('escapes a configured value rather than trusting the env', () => {
    const html = renderHelpPage({ ...NONE, hours: '<script>alert(1)</script>', available: true });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('leads a child-safety emergency with the police, not with us', () => {
    // Sua answers in working hours; a child in danger cannot wait for that.
    const html = renderHelpPage(NONE);
    expect(html).toMatch(/immediate danger[\s\S]{0,80}police/i);
  });
});
