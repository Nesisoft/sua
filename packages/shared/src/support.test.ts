import {
  EMERGENCY_CONTACT_IDS,
  IMMEDIATE_DANGER_CONTACT_IDS,
  isDialable,
  mailtoUrl,
  supportSubject,
  telUrl,
  whatsappUrl,
} from './support';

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

describe('isDialable', () => {
  it('accepts the local forms an emergency number actually takes', () => {
    // E.164 validation would reject every one of these, which is why the
    // emergency numbers deliberately do not use it.
    for (const n of ['112', '191', '055 100 0900', '0800 800 800', '(030) 277-3906', '+233302773906']) {
      expect(isDialable(n)).toBe(true);
    }
  });

  it('rejects what cannot be dialled at all', () => {
    for (const n of ['', '  ', 'call the police', 'DOVVSU', '11', 'tel:112', '1234567890123456']) {
      expect(isDialable(n)).toBe(false);
    }
  });

  it('is lenient about a merely odd number — that is an ops correction', () => {
    // Silently swallowing a typo'd but dialable number would hide the mistake;
    // publishing it means someone notices and fixes the env var.
    expect(isDialable('0551000900')).toBe(true);
  });
});

describe('IMMEDIATE_DANGER_CONTACT_IDS', () => {
  it('names only ids that exist', () => {
    for (const id of IMMEDIATE_DANGER_CONTACT_IDS) {
      expect(EMERGENCY_CONTACT_IDS).toContain(id);
    }
  });

  it('leads with the police — the fastest route to someone who can attend', () => {
    expect(IMMEDIATE_DANGER_CONTACT_IDS[0]).toBe('police');
  });
});
