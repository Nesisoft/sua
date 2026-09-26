/**
 * How a person reaches Sua for help.
 *
 * Every channel is optional and independently configured. That is deliberate:
 * the alternative — a hardcoded default — means shipping a phone number nobody
 * answers, which is worse than publishing none. A channel that is not set is
 * simply not offered, and the help surfaces fall back to the things a user can
 * already do for themselves.
 */
export interface SupportChannelsDto {
  /** Voice line, E.164. */
  phoneE164: string | null;
  /** WhatsApp, E.164. Ghana's default messaging channel, so it is listed first. */
  whatsappE164: string | null;
  email: string | null;
  /** Free text, e.g. "Mon–Fri, 8am–6pm GMT". Sets the expectation for a reply. */
  hours: string | null;
  /** True when at least one direct channel is published. */
  available: boolean;
  /**
   * Who to call before Sua when a child is at risk. Independent of `available`:
   * these are national services, published whether or not Sua has a line yet.
   */
  emergency: EmergencyContactDto[];
}

/** Strip the leading '+' — wa.me takes a bare MSISDN. */
export function whatsappUrl(e164: string, message?: string): string {
  const msisdn = e164.replace(/[^0-9]/g, '');
  const q = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${msisdn}${q}`;
}

export function telUrl(e164: string): string {
  return `tel:${e164.replace(/[^0-9+]/g, '')}`;
}

export function mailtoUrl(email: string, subject?: string): string {
  const q = subject ? `?subject=${encodeURIComponent(subject)}` : '';
  return `mailto:${email}${q}`;
}

/**
 * A subject line that tells the reader who is writing before they open it.
 * Never includes anything beyond the role and a reference the user already has.
 */
export function supportSubject(role: string | null, reference?: string | null): string {
  const who = role ? `${role[0].toUpperCase()}${role.slice(1)}` : 'Sua';
  return reference ? `Sua help — ${who} — ${reference}` : `Sua help — ${who}`;
}

/**
 * The emergency services a person should reach BEFORE Sua when a child is at
 * risk. Sua answers in working hours; a child in danger cannot wait for that,
 * and until now every surface that said "contact the police first" gave no
 * number at all.
 *
 * These are PUBLIC NATIONAL numbers, not Sua's own line — so unlike the
 * SUPPORT_* channels above they ship with a default rather than empty. That
 * distinction matters: a Sua number depends on Sua hiring someone to answer it,
 * and publishing one nobody answers is worse than none; a national emergency
 * number is there whether or not we are.
 *
 * ⚠️ EVERY NUMBER BELOW IS UNVERIFIED and must be confirmed against the
 * publishing body before the pilot. They are env-overridable for exactly that
 * reason: a correction is an env change, not a deploy, and setting a var empty
 * removes that contact immediately.
 */
export const EMERGENCY_CONTACT_IDS = [
  'police',
  'dovvsu',
  'child_helpline',
  'domestic_violence',
] as const;
export type EmergencyContactId = (typeof EMERGENCY_CONTACT_IDS)[number];

export interface EmergencyContactDto {
  id: EmergencyContactId;
  name: string;
  /** One or more numbers, spaced exactly as a person would key them. */
  numbers: string[];
  /** One line on when to use this one rather than another. */
  detail: string;
}

/**
 * The two to show when someone is describing something happening NOW — in a
 * dialog there is no room for four, and the other two are follow-up services.
 */
export const IMMEDIATE_DANGER_CONTACT_IDS: readonly EmergencyContactId[] = ['police', 'dovvsu'];

/**
 * An emergency number is deliberately NOT validated as E.164.
 *
 * `112` is a three-digit short code, `0800 800 800` is a domestic toll-free
 * line, and `055 100 0900` is how a Ghanaian keys a local mobile — `isE164`
 * rejects all three. Someone in an emergency dials locally, so the local form
 * is the correct one to publish; E.164 is for dialling in from abroad.
 *
 * This only rejects what cannot be dialled at all (letters, a bare label, an
 * implausibly short string), so a typo'd but dialable number still publishes —
 * that is an ops correction, not something to silently swallow.
 */
export function isDialable(v: string): boolean {
  const trimmed = v.trim();
  // An optional leading '+', then only digits and the separators people write:
  // '(030) 277-3906' is a number, 'tel:112' and 'call the police' are not.
  if (!/^\+?[0-9\s()-]+$/.test(trimmed)) return false;
  const digits = trimmed.replace(/[^0-9]/g, '');
  return digits.length >= 3 && digits.length <= 15;
}
