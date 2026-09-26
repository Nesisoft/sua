/**
 * The meeting point: where an in-person lesson happens, and how the two parties
 * reach each other once they are committed to meeting.
 *
 * This is the one place Sua deliberately hands over personal contact detail, so
 * the rules are tight and they live here next to the types:
 *
 *   * Coordinates and phone numbers are exchanged ONLY on a confirmed contract
 *     (an admin matched the booking), and ONLY between its two parties.
 *   * Nothing here is ever exposed in discovery or search — a tutor browsing
 *     families still sees the coarse ~5km geohash and nothing else.
 *   * Access ends when the contract does, and immediately if safeguarding
 *     suspends it.
 *   * Every read is written to `audit_log`, and the parent is notified the first
 *     time a tutor is shown their location.
 *
 * Reversing the old "coarse geohash only" rule was an explicit product decision
 * (2026-09) taken because the product could not otherwise work: an in-person
 * tutor has to arrive at a door, and the address was never a secret from the one
 * person who must physically be there.
 */

/** A point on the map, plus the last few metres a map cannot give you. */
export interface LessonLocationDto {
  latitude: number;
  longitude: number;
  /** Free text for the final approach — "blue gate, opposite the Shell station". */
  label: string | null;
  /** When the parent last set or moved the pin. */
  setAt: string | null;
}

export interface SetLessonLocationRequest {
  latitude: number;
  longitude: number;
  label?: string;
}

/**
 * A correction the assigned TUTOR proposes after actually going there.
 *
 * The failure this exists for: a tutor follows the pin, reaches the right
 * building, and is led to the wrong side of the house. He is standing on the
 * correct spot and the product has no way for him to say so — and an unfindable
 * house becomes `no_access`, which pays him a fraction of the lesson out of the
 * family's escrow for a lesson nobody taught.
 *
 * It is a SUGGESTION, never a write. Only the parent approving copies it into
 * the real location. That split is load-bearing: the published Privacy Policy
 * says in three places that the parent chooses the spot, and keeping the tutor's
 * hand off `location*` is what keeps that text true without a version bump —
 * and so without a second forced re-consent days after the 2026-09-10 one.
 */
export interface SuggestLessonLocationRequest {
  latitude: number;
  longitude: number;
  /**
   * What the tutor wants the family to know about the last few metres. Usually
   * the part that actually solves it — the coordinates were already roughly
   * right, the approach was not.
   */
  label?: string;
}

/**
 * An outstanding tutor correction, as the parent is shown it.
 *
 * One per contract: what matters is "is there a correction waiting?", not a
 * history of where a family's home is not. A newer suggestion replaces an older
 * one; approving or rejecting clears it.
 */
export interface LessonLocationSuggestionDto {
  latitude: number;
  longitude: number;
  label: string | null;
  /** Who proposed it — always the contract's tutor. */
  byName: string | null;
  at: string;
  /**
   * How far the suggestion sits from the pin the parent set, in metres, or null
   * when there is no pin yet to compare against. The parent decides with this:
   * a 15m nudge round the back of the house is an obviously good correction, a
   * 4km jump means the tutor went to the wrong place entirely and the family
   * should look before accepting.
   */
  metresFromCurrent: number | null;
}

/**
 * The counterpart's callable number. Present only once the contract is
 * confirmed and live; `null` at every other moment, which is what the clients
 * key their "call" affordance off.
 */
export interface MeetingContactDto {
  userId: string;
  fullName: string | null;
  phoneE164: string | null;
  /** 'teacher' when the caller is the parent, and vice versa. */
  role: 'parent' | 'teacher';
}

export interface MeetingPointDto {
  contractId: string;
  /** In-person contracts need a location; a fully virtual one never does. */
  needsLocation: boolean;
  /** Null until the parent sets it, or once access has ended. */
  location: LessonLocationDto | null;
  /**
   * An outstanding correction from the tutor, or null.
   *
   * Both parties see it: the parent to act on, the tutor so they know their
   * correction is pending rather than lost. Null once approved or rejected.
   */
  suggestion: LessonLocationSuggestionDto | null;
  /** Null until the contract is confirmed, or once it has ended. */
  contact: MeetingContactDto | null;
  /**
   * Whether the caller may currently see the two fields above. False once the
   * contract is completed, cancelled or suspended — the clients show the
   * "this arrangement has ended" copy rather than an empty card.
   */
  disclosed: boolean;
}

/**
 * A `geo:` URI opens the device's default map app (Google Maps, Waze, Apple
 * Maps) with a dropped pin; the `q=` duplicate is what makes the pin appear
 * rather than just centring the view. Android and iOS both honour it.
 *
 * Kept beside the web fallback so the two can never drift apart.
 */
export function geoUri(lat: number, lng: number, label?: string | null): string {
  const q = label ? `${lat},${lng}(${encodeURIComponent(label)})` : `${lat},${lng}`;
  return `geo:${lat},${lng}?q=${q}`;
}

/**
 * Universal Google Maps URL — works in any browser and deep-links into the
 * Google Maps app when it is installed. Needs no API key, which is why
 * navigation works today even though the in-app map picker needs one.
 */
export function mapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

/** Dialer link. Callers pass an E.164 number straight through. */
export function telUri(phoneE164: string): string {
  return `tel:${phoneE164}`;
}

/**
 * Guard against the classic swapped-pair mistake and against a pin the device
 * never actually resolved (0,0 is in the Gulf of Guinea, ~380km off Ghana —
 * close enough to look plausible on a Ghanaian map, which is exactly why it
 * needs rejecting explicitly).
 */
export function isPlausibleCoordinate(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

// --- admin: the disclosure trail --------------------------------------------

/**
 * One tutor look at a family's location.
 *
 * The Privacy Policy promises, in §3a, that Sua "can say exactly who had your
 * details and from when". This is that answer, and it is the ONLY meeting-point
 * surface an admin gets.
 */
export interface MeetingPointAccessDto {
  actorId: string | null;
  actorName: string | null;
  at: string;
}

/**
 * What an operator may see about a contract's meeting point.
 *
 * Deliberately carries **no coordinates and no phone number**. The disclosure
 * rule the policy states is "the matched tutor only" — widening it to every
 * console user would make the published text untrue. An operator investigating
 * a dispute needs to know whether a pin exists and who looked at it, which is
 * exactly this and nothing more.
 */
export interface MeetingPointAuditDto {
  contractId: string;
  /** In-person contracts need a pin; a fully virtual one never does. */
  needsLocation: boolean;
  hasLocation: boolean;
  /** Whether the parent wrote a "last few metres" note — not the note itself. */
  hasLabel: boolean;
  locationSetAt: string | null;
  /** Whether the two parties can currently see each other's details. */
  disclosed: boolean;
  /** Newest first. */
  reads: MeetingPointAccessDto[];
}

/**
 * The standing video room for a contract's virtual lessons (migration 0015).
 *
 * The in-person sibling of this file's meeting point: a lesson happens either at
 * a place or in a room, and both are per-contract. Unlike the location, the link
 * is set by the TUTOR (they hold the Zoom/Meet account) and discloses nothing
 * about either party, so it is not gated or audited on read.
 */
export interface MeetingLinkDto {
  contractId: string;
  /** null = the tutor has not set one yet. */
  meetingLink: string | null;
  /** ISO timestamp of the last change, or null. */
  setAt: string | null;
}
