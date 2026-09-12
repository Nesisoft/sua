import { mailtoUrl, supportSubject, telUrl, whatsappUrl } from './support';

describe('whatsappUrl', () => {
  it('strips the + — wa.me takes a bare MSISDN', () => {
    expect(whatsappUrl('+233244556677')).toBe('https://wa.me/233244556677');
  });

  it('tolerates spacing a human typed into an env var', () => {
    expect(whatsappUrl('+233 24 455 6677')).toBe('https://wa.me/233244556677');
  });

  it('encodes a prefilled message', () => {
    expect(whatsappUrl('+233244556677', 'Sua help — Parent')).toBe(
      'https://wa.me/233244556677?text=Sua%20help%20%E2%80%94%20Parent',
    );
  });
});

describe('telUrl', () => {
  it('keeps the + so the dialer places an international call', () => {
    expect(telUrl('+233 244 556677')).toBe('tel:+233244556677');
  });
});

describe('mailtoUrl', () => {
  it('adds an encoded subject when given one', () => {
    expect(mailtoUrl('help@example.com', 'Sua help — Tutor')).toBe(
      'mailto:help@example.com?subject=Sua%20help%20%E2%80%94%20Tutor',
    );
  });

  it('omits the query entirely with no subject', () => {
    expect(mailtoUrl('help@example.com')).toBe('mailto:help@example.com');
  });
});

describe('supportSubject', () => {
  it('names the role so the reader knows who is writing', () => {
    expect(supportSubject('parent')).toBe('Sua help — Parent');
  });

  it('carries a reference the user already has', () => {
    expect(supportSubject('teacher', 'REF-9')).toBe('Sua help — Teacher — REF-9');
  });

  it('degrades when the sender is signed out and has no role', () => {
    expect(supportSubject(null)).toBe('Sua help — Sua');
  });
});
