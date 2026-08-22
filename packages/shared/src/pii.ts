/**
 * PII masking for in-app messaging (Phase 6). The reliability premise of Sua is
 * that parents and teachers communicate *without* exchanging personal phone
 * numbers. Message bodies are therefore redacted server-side before they are
 * stored or delivered: phone-number and email patterns are replaced with a
 * fixed token so a contact detail can never leak through the thread.
 *
 * Pure + deterministic so it can be unit-tested and reused across services.
 */

/** The token substituted for a detected contact detail. */
export const PII_REDACTION = '••••';

/** Emails: local@domain.tld. */
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/**
 * Phone-like runs: an optional leading `+`, then a run of digits interleaved
 * only with spaces, dashes, dots, or parentheses. Letters break the run, so
 * ordinary prose ("3 sessions", "book 2 hours") is never swept up. A candidate
 * is only redacted when it carries enough digits to be a real number
 * (Ghana local = 10, E.164 = up to 15).
 */
const PHONE_CANDIDATE_RE = /[+(]?\d[\d\s().-]{7,}\d/g;
const MIN_PHONE_DIGITS = 9;
const MAX_PHONE_DIGITS = 15;

/**
 * URLs are exempt from redaction.
 *
 * A video-call link is the ONE contact detail the two parties are supposed to
 * exchange — and a Zoom link carries an 11-digit meeting id
 * (`https://zoom.us/j/98765432101`) that the phone rule above would otherwise
 * eat, silently turning a working link into `••••`. Links are matched first and
 * held aside, so no masking ever runs over them.
 */
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"']+/gi;

/**
 * Placeholder for a held-aside URL. The delimiter is a Unicode private-use
 * codepoint, which cannot appear in a real message body — so a user typing
 * something like "URL0" can never collide with a slot.
 */
const URL_SLOT = (i: number): string => `\uE000URL${i}\uE000`;
const URL_SLOT_RE = /\uE000URL(\d+)\uE000/g;

export interface MaskResult {
  masked: string;
  /** Number of substitutions made (emails + phone numbers). */
  redactions: number;
}

/**
 * Redact phone numbers and email addresses from a free-text message body.
 * Returns the masked text and how many substitutions were made.
 */
export function maskPii(text: string): MaskResult {
  let redactions = 0;

  // Hold URLs aside before anything else runs; they are restored verbatim at the
  // end, so neither the email nor the phone rule can touch them.
  const urls: string[] = [];
  let masked = text.replace(URL_RE, (url) => {
    urls.push(url);
    return URL_SLOT(urls.length - 1);
  });

  // Emails next (they can contain digits that would otherwise trip the phone rule).
  masked = masked.replace(EMAIL_RE, () => {
    redactions += 1;
    return PII_REDACTION;
  });

  masked = masked.replace(PHONE_CANDIDATE_RE, (candidate) => {
    const digits = candidate.replace(/\D/g, '').length;
    if (digits >= MIN_PHONE_DIGITS && digits <= MAX_PHONE_DIGITS) {
      redactions += 1;
      return PII_REDACTION;
    }
    return candidate;
  });

  masked = masked.replace(URL_SLOT_RE, (_slot, i: string) => urls[Number(i)]);
  return { masked, redactions };
}

/** Convenience predicate: does this text contain a contact detail? */
export function containsPii(text: string): boolean {
  return maskPii(text).redactions > 0;
}
