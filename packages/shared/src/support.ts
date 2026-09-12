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
