import { SupportService } from './support.service';

const svc = (env: Record<string, string>) =>
  new SupportService({ env: { ...env } } as never);

describe('SupportService.channels', () => {
  it('publishes nothing when nothing is configured', () => {
    const c = svc({}).channels();
    expect(c).toEqual({
      phoneE164: null,
      whatsappE164: null,
      email: null,
      hours: null,
      available: false,
    });
  });

  it('trims — a trailing newline from a dashboard paste breaks a tel: link', () => {
    const c = svc({ SUPPORT_PHONE_E164: ' +233302000000\n' }).channels();
    expect(c.phoneE164).toBe('+233302000000');
    expect(c.available).toBe(true);
  });

  it('treats whitespace-only as unset rather than as an empty link', () => {
    expect(svc({ SUPPORT_EMAIL: '   ' }).channels().email).toBeNull();
  });

  it('refuses a local-format number — wa.me/0244556677 reaches nobody', () => {
    // The rule is "never publish a contact that does not work". A value that is
    // merely non-empty would be published as the PRIMARY channel and fail silently.
    const c = svc({ SUPPORT_WHATSAPP_E164: '0244556677' }).channels();
    expect(c.whatsappE164).toBeNull();
    expect(c.available).toBe(false);
  });

  it('accepts an E.164 number a human spaced out', () => {
    expect(svc({ SUPPORT_PHONE_E164: '+233 (24) 455-6677' }).channels().phoneE164).toBe(
      '+233 (24) 455-6677',
    );
  });

  it('refuses something that is not an email address', () => {
    expect(svc({ SUPPORT_EMAIL: 'call the office' }).channels().email).toBeNull();
  });

  it('does not let hours alone imply a contact line exists', () => {
    const c = svc({ SUPPORT_HOURS: 'Mon-Fri' }).channels();
    expect(c.hours).toBe('Mon-Fri');
    expect(c.available).toBe(false);
  });
});
