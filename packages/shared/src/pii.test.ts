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
