/**
 * Lesson rooms for online lessons (migration 0020).
 *
 * Two ways a contract can get its room, chosen by the API's
 * `MEETING_ROOM_PROVIDER` setting:
 *
 *  - `tutor` (the default): the tutor pastes a link to their own Google Meet,
 *    Zoom or Microsoft Teams room. Only those three services are accepted.
 *  - `google`: Sua creates a Google Meet room for the contract when the match is
 *    confirmed, from its own Google Workspace account, and locks it when the
 *    arrangement ends or the tutor is suspended. Tutors no longer set a link.
 *
 * The client never needs to know the setting itself: each virtual session says
 * who provides its room (`SessionDto.meetingRoomBy`).
 */

/** The API's setting. */
export const MEETING_ROOM_PROVIDERS = ['tutor', 'google'] as const;
export type MeetingRoomProvider = (typeof MEETING_ROOM_PROVIDERS)[number];

/** Who provides a session's room, as a client needs to know it. */
export type MeetingRoomBy = 'sua' | 'tutor';

/**
 * The video services a tutor may paste a link to. Exact hosts, except Zoom,
 * which serves meetings from per-region subdomains (`us02web.zoom.us`).
 */
export const MEETING_LINK_SERVICES = 'Google Meet, Zoom or Microsoft Teams';
const EXACT_HOSTS = ['meet.google.com', 'zoom.us', 'teams.microsoft.com', 'teams.live.com'];
const SUBDOMAIN_HOSTS = ['zoom.us'];

/** What a tutor is told when a link is refused. */
export const MEETING_LINK_REFUSED =
  `Paste a link to a ${MEETING_LINK_SERVICES} room. The link must start with https://.`;

/** Longest link accepted, the same limit the API has always applied. */
export const MEETING_LINK_MAX_LENGTH = 512;

/**
 * Whether `link` is an https link to one of the accepted video services.
 *
 * Parsed by hand rather than with `URL`: this runs in the mobile apps too, and
 * React Native's `URL` does not implement `hostname`. The rules are strict on
 * purpose — a link families and children tap must go where it says:
 *  - https only, no user name or password before the host, no port;
 *  - nothing that could hide a different host (whitespace, a backslash, a
 *    control character);
 *  - the host is one of the services above, compared exactly
 *    (`meet.google.com.evil.com` and `evilzoom.us` are refused).
 */
export function isAllowedMeetingLink(link: unknown): link is string {
  const host = meetingLinkHost(link);
  if (host === null) return false;
  if (EXACT_HOSTS.includes(host)) return true;
  return SUBDOMAIN_HOSTS.some((base) => {
    if (!host.endsWith(`.${base}`)) return false;
    const label = host.slice(0, -(base.length + 1));
    // One or more DNS labels: letters, digits and hyphens, no empty label.
    return label.split('.').every((l) => /^[a-z0-9-]+$/.test(l) && !l.startsWith('-') && !l.endsWith('-'));
  });
}

/** Whether `link` is a Google Meet room — the only kind Sua creates. */
export function isGoogleMeetLink(link: unknown): link is string {
  return meetingLinkHost(link) === 'meet.google.com';
}

/**
 * The lower-cased host of an https link, or null when the link breaks any of
 * the structural rules above (so the host could not be trusted to be the one a
 * browser would visit).
 */
function meetingLinkHost(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  if (link.length === 0 || link.length > MEETING_LINK_MAX_LENGTH) return null;
  for (let i = 0; i < link.length; i++) {
    const c = link.charCodeAt(i);
    // Control characters, space, backslash and DEL: none belongs in a link, and
    // each has been used to make a browser read a different host than a check did.
    if (c <= 0x20 || c === 0x5c || c === 0x7f) return null;
  }
  const scheme = 'https://';
  if (link.slice(0, scheme.length).toLowerCase() !== scheme) return null;
  const rest = link.slice(scheme.length);
  let end = rest.length;
  for (const stop of ['/', '?', '#']) {
    const at = rest.indexOf(stop);
    if (at !== -1 && at < end) end = at;
  }
  const authority = rest.slice(0, end);
  if (authority.length === 0) return null;
  if (authority.includes('@') || authority.includes(':')) return null;
  const host = authority.toLowerCase();
  return host.endsWith('.') ? host.slice(0, -1) : host;
}

/**
 * A contract's room, as the admin console sees it. Deliberately WITHOUT the
 * link: the room is for the two parties and the child. Staff need to know
 * whether it works, not to hold a key to a child's lesson.
 */
export interface MeetingRoomStatusDto {
  contractId: string;
  /** Who provides this contract's room under the current setting. */
  by: MeetingRoomBy;
  /** Whether the contract has any online lesson line. */
  online: boolean;
  /**
   * - `ready`: a room exists and can be joined;
   * - `pending`: Sua has not managed to create the room yet (it keeps trying);
   * - `missing`: the tutor has not added a link yet (tutor setting);
   * - `locked`: Sua's room is closed because the arrangement is not live;
   * - `hidden`: a tutor's link is no longer shown because the arrangement is not live;
   * - `none`: an in-person arrangement, with no room.
   */
  status: 'ready' | 'pending' | 'missing' | 'locked' | 'hidden' | 'none';
  /** When the current room or link was set, ISO. */
  setAt: string | null;
  /** When Sua's room was locked, ISO. */
  lockedAt: string | null;
}

/** Admin: replace or clear a contract's room. The reason is recorded. */
export interface ResetMeetingRoomRequest {
  reason: string;
}
