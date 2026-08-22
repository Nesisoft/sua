import { containsPii, maskPii, PII_REDACTION } from './pii';

describe('maskPii (in-app message redaction)', () => {
  it('redacts a Ghana local mobile number', () => {
    const { masked, redactions } = maskPii('Call me on 0241234567 after 5pm');
    expect(masked).toBe(`Call me on ${PII_REDACTION} after 5pm`);
    expect(redactions).toBe(1);
  });

  it('redacts an E.164 Ghana number with spaces', () => {
    expect(maskPii('reach me at +233 24 123 4567').masked).toBe(
      `reach me at ${PII_REDACTION}`,
    );
  });

  it('redacts dashed and parenthesised formats', () => {
    expect(maskPii('024-123-4567').masked).toBe(PII_REDACTION);
    expect(maskPii('(024) 123 4567').masked).toBe(PII_REDACTION);
  });

  it('redacts email addresses', () => {
    const { masked, redactions } = maskPii('email me kwame.mensah@gmail.com please');
    expect(masked).toBe(`email me ${PII_REDACTION} please`);
    expect(redactions).toBe(1);
  });

  it('redacts multiple contact details in one message', () => {
    const { redactions } = maskPii('0241234567 or teacher@sua.gh works');
    expect(redactions).toBe(2);
  });

  it('leaves ordinary prose and small numbers untouched', () => {
    for (const clean of [
      'Great progress today, 3 sessions this week',
      'We covered chapters 5 to 8',
      'See you at 4:30 on the 12th',
      'The homework has 20 questions',
      'GH₵100 for the month',
    ]) {
      const { masked, redactions } = maskPii(clean);
      expect(masked).toBe(clean);
      expect(redactions).toBe(0);
    }
  });

  it('does not treat an 8-digit date run as a phone number', () => {
    expect(maskPii('term starts 2026-01-06').masked).toBe('term starts 2026-01-06');
  });

  it('containsPii reflects whether a detail was found', () => {
    expect(containsPii('my number is 0241234567')).toBe(true);
    expect(containsPii('thanks, see you tomorrow')).toBe(false);
  });
});

describe('maskPii and links', () => {
  it('leaves a Zoom link intact', () => {
    // The bug: the 11-digit meeting id matched the phone rule, so the one contact
    // detail the two parties ARE meant to exchange got redacted.
    const { masked, redactions } = maskPii('Join here: https://zoom.us/j/98765432101');
    expect(masked).toContain('https://zoom.us/j/98765432101');
    expect(redactions).toBe(0);
  });

  it('leaves Meet, Teams and a bare www link intact', () => {
    for (const url of [
      'https://meet.google.com/abc-defg-hij',
      'https://teams.microsoft.com/l/meetup-join/19%3ameeting_1234567890',
      'www.zoom.us/j/12345678901',
    ]) {
      expect(maskPii(`Link: ${url}`).masked).toContain(url);
    }
  });

  it('still redacts a phone number sitting next to a link', () => {
    const { masked, redactions } = maskPii('https://zoom.us/j/98765432101 or call 0244123456');
    expect(masked).toContain('https://zoom.us/j/98765432101');
    expect(masked).not.toContain('0244123456');
    expect(redactions).toBe(1);
  });

  it('still redacts an email that is not part of a URL', () => {
    const { masked } = maskPii('mail me at tutor@example.com');
    expect(masked).not.toContain('tutor@example.com');
  });
});
