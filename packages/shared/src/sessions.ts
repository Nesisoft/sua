/**
 * Session lifecycle contracts (Phase 3): scheduling, the mutual-scan check-in,
 * session logs, and ward-device pairing. No money moves in this phase — the
 * statuses + events set here are what Phase 4 settles.
 */
import type { MeetingRoomBy } from './meeting-room';
import type { SessionEventType, SessionMode, SessionStatus } from './enums';

export interface SessionDto {
  id: string;
  contractId: string;
  contractSubjectId: string;
  teacherId: string;
  wardId: string;
  subjectId: string;
  mode: SessionMode;
  status: SessionStatus;
  scheduledStart: string;
  scheduledEnd: string;
  openedAt: string | null;
  closedAt: string | null;
  durationMinutes: number | null;
  amountMinor: number;
  currency: string;
  createdAt: string;
  /**
   * Display-name enrichment (optional, additive) so clients render readable
   * session cards without extra lookups. `wardName` is the ward's FIRST name
   * only (privacy-minimal — the assigned teacher needs to identify the child,
   * not hold their full PII).
   */
  subjectName?: string;
  /** All subjects this session covers (per-session model); `subjectName` is the first. */
  subjectNames?: string[];
  /**
   * Where a virtual lesson actually happens: the contract's room, or for a lesson
   * that has already opened, the room it opened in. Only sent while the
   * arrangement is live — a link is not shown once it has ended or the tutor is
   * suspended.
   */
  externalLink?: string;
  /**
   * Who provides this lesson's room (virtual lessons only). `sua`: Sua creates a
   * Google Meet room, and the tutor cannot change it. `tutor`: the tutor adds a
   * link to their own Google Meet, Zoom or Teams room.
   */
  meetingRoomBy?: MeetingRoomBy;
  /** The session's level (per-session model) — the card's headline. */
  levelCode?: string;
  levelName?: string;
  wardName?: string;
  teacherName?: string;
  /**
   * The tutor's APPROVED photo, as a stable URL on this API, or null when they
   * have none. Same URL the discovery card uses — a photo still awaiting review
   * is never reachable from here.
   */
  teacherPhotoUrl?: string | null;
}

export interface SessionEventDto {
  id: string;
  eventType: SessionEventType;
  actorId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface SessionDetailDto extends SessionDto {
  events: SessionEventDto[];
  log: SessionLogDto | null;
}

// --- check-in (mutual scan, §6) ---

/** Server returns the nonce; the QR encodes nonce + sessionId. The hash never leaves the server. */
export interface CheckinTokenResponse {
  sessionId: string;
  kind: 'open' | 'close';
  nonce: string;
  expiresAt: string;
}

export interface ScanRequest {
  nonce: string;
  lat?: number;
  lng?: number;
  deviceId?: string;
}

/** A paired ward device scanning on the parent's behalf authenticates with its secret. */
export interface WardScanRequest extends ScanRequest {
  wardDeviceId: string;
  deviceSecret: string;
}

export interface NoAccessRequest {
  note?: string;
}

// --- virtual ---

export interface VirtualJoinResponse {
  status: SessionStatus;
  bothJoined: boolean;
  /**
   * The room to actually go to, when one is known. Returned so an account-free
   * student who redeems a join code has somewhere to go — without it they are
   * marked present and then left on a dead end.
   */
  externalLink?: string | null;
}

export interface VirtualOpenRequest {
  externalLink?: string;
}

// --- account-free student join (Phase 7) ---

/** Parent issues a one-time code for a virtual session; the student redeems it. */
export interface StudentJoinCodeResponse {
  sessionId: string;
  code: string;
  /** Deep link the parent can share (carries the code). */
  link: string;
  expiresAt: string;
}

export interface RedeemStudentJoinRequest {
  code: string;
}

// --- session log ---

export interface SubmitSessionLogRequest {
  topicsCovered: string;
  engagement: 1 | 2 | 3;
  homework?: string;
  parentNotes?: string;
}

export interface SessionLogDto {
  sessionId: string;
  topicsCovered: string;
  engagement: number | null;
  homework: string | null;
  parentNotes: string | null;
  submittedAt: string;
}

// --- ward-device pairing (parent-issued, scan-only) ---

export interface WardDeviceDto {
  id: string;
  wardId: string;
  deviceLabel: string | null;
  isActive: boolean;
  authorisedAt: string;
  revokedAt: string | null;
}

export interface CreateWardDeviceRequest {
  deviceLabel?: string;
}

/** Returned once at creation — the parent shares this code with the ward's device. */
export interface CreateWardDeviceResponse extends WardDeviceDto {
  pairingCode: string;
}

export interface PairWardDeviceRequest {
  pairingCode: string;
  deviceLabel?: string;
  pushToken?: string;
}

/** Standing secret the ward device presents on each scan (store it on the device). */
export interface PairWardDeviceResponse {
  wardDeviceId: string;
  wardId: string;
  deviceSecret: string;
}

/**
 * How an admin resolves a lesson that was delivered but never written up.
 *
 * `settle` supplies the missing write-up — the session goes to `verified` and
 * the ordinary sweep pays it out after the contract's own auto-release window,
 * so the family keeps the window to dispute it they would have had anyway.
 * `refund` cancels the lesson, freeing the escrow reserved against it.
 */
export const STUCK_SESSION_OUTCOMES = ['settle', 'refund'] as const;
export type StuckSessionOutcome = (typeof STUCK_SESSION_OUTCOMES)[number];

/**
 * The only statuses this resolution applies to.
 *
 * `closed` has exactly one exit in the state machine and only the tutor can take
 * it, so a removed tutor's session is frozen with no transition available at
 * all. `open` is the same story one step earlier.
 */
export const RESOLVABLE_STUCK_STATUSES = ['open', 'closed'] as const;

/**
 * Check-in opens this many minutes before a lesson starts: a tutor's "I've
 * arrived" for an in-person lesson, and either side's "Join" for an online one.
 *
 * The API refuses an earlier check-in, and both apps hold the button back until
 * then, so the two agree. Before this the apps said "Check-in opens 15 minutes
 * before the session" while the API accepted an arrival at any time, so a lesson
 * could be opened hours early and the attendance record said nothing useful about
 * when the lesson really happened.
 */
export const CHECKIN_OPENS_MINUTES_BEFORE = 15;

/** When check-in opens for a lesson starting at `scheduledStart`. */
export function checkinOpensAt(scheduledStart: string | Date): Date {
  const start = scheduledStart instanceof Date ? scheduledStart : new Date(scheduledStart);
  return new Date(start.getTime() - CHECKIN_OPENS_MINUTES_BEFORE * 60_000);
}

/**
 * Whether check-in is open now. An unreadable start time reads as OPEN: the API
 * is the gate, and a client must never lock someone out of a lesson because it
 * could not parse a date.
 */
export function checkinIsOpen(scheduledStart: string | Date, now: Date = new Date()): boolean {
  const opens = checkinOpensAt(scheduledStart).getTime();
  if (Number.isNaN(opens)) return true;
  return now.getTime() >= opens;
}
