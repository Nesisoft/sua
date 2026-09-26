import type { EmergencyContactDto, SupportChannelsDto } from '@sua/shared';
import { renderHelpPage } from './help-page';

const EMERGENCY: EmergencyContactDto[] = [
  { id: 'police', name: 'Police emergency', numbers: ['112'], detail: 'Anything happening now.' },
  {
    id: 'child_helpline',
    name: 'Helpline of Hope',
    numbers: ['0800 800 800', '0800 900 900'],
    detail: 'National helpline.',
  },
];

const NONE: SupportChannelsDto = {
  phoneE164: null,
  whatsappE164: null,
  email: null,
  hours: null,
  available: false,
  emergency: [],
};

describe('renderHelpPage', () => {
  it('offers every configured channel as a working link', () => {
    const html = renderHelpPage({
      phoneE164: '+233302000000',
      whatsappE164: '+233244556677',
      email: 'help@example.com',
      hours: 'Mon–Fri, 8am–6pm GMT',
      available: true,
      emergency: [],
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

  it('gives an emergency number as a dialable link, not just the word "police"', () => {
    const html = renderHelpPage({ ...NONE, emergency: EMERGENCY });
    expect(html).toContain('tel:112');
    expect(html).toContain('Police emergency');
    // A contact with a second line gets BOTH dialable, not one and a footnote.
    expect(html).toContain('tel:0800800800');
    expect(html).toContain('tel:0800900900');
  });

  it('puts the emergency numbers above our own details', () => {
    // Someone reading this page because a child is at risk must not have to
    // scroll past a WhatsApp link to find the police number.
    const html = renderHelpPage({
      ...NONE,
      whatsappE164: '+233244556677',
      available: true,
      emergency: EMERGENCY,
    });
    expect(html.indexOf('tel:112')).toBeGreaterThan(-1);
    expect(html.indexOf('tel:112')).toBeLessThan(html.indexOf('wa.me'));
  });

  it('still warns about immediate danger when no emergency number is published', () => {
    // Suppressing a wrong number must not suppress the advice.
    const html = renderHelpPage(NONE);
    expect(html).toMatch(/immediate danger/i);
    expect(html).not.toMatch(/tel:/);
  });

  it('escapes an emergency contact rather than trusting the env', () => {
    const html = renderHelpPage({
      ...NONE,
      emergency: [{ id: 'police', name: '<script>x</script>', numbers: ['112'], detail: 'd' }],
    });
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
