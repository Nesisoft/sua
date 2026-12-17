import { isAllowedMeetingLink, type MeetingRoomBy, type MeetingRoomProvider } from '@sua/shared';
import type { Contract } from '../../database/entities';

/**
 * Who sees a contract's lesson room, and who provides it.
 *
 * Pure functions on the contract row, so the sessions module can apply the same
 * rule without depending on the contracts module (which already depends on it).
 */

/** An arrangement whose room may be shown and used. */
export const LIVE_CONTRACT_STATUSES = ['pending', 'trial', 'active'] as const;

export function contractIsLive(c: Pick<Contract, 'confirmedBy' | 'status'>): boolean {
  return !!c.confirmedBy && (LIVE_CONTRACT_STATUSES as readonly string[]).includes(c.status);
}

/**
 * The link to show for this contract's lessons, or undefined.
 *
 * Shown only while the arrangement is live: once it has ended, or the tutor is
 * suspended, nobody is sent to that room any more — a tutor's own room cannot
 * be closed by Sua, so not showing it is all Sua can do. A locked Sua room is
 * not shown either, and a link that is not to an accepted video service is
 * never shown, whatever was stored before the rule existed.
 */
export function visibleRoomLink(
  c: Pick<Contract, 'confirmedBy' | 'status' | 'meetingLink' | 'meetingSpaceLockedAt'>,
): string | undefined {
  if (!contractIsLive(c) || c.meetingSpaceLockedAt) return undefined;
  return isAllowedMeetingLink(c.meetingLink) ? c.meetingLink : undefined;
}

/**
 * `sua` when Sua provides this contract's room: under the Google setting, or
 * for a contract that already has a Sua room (created before the setting was
 * switched back). A tutor cannot change a Sua room.
 */
export function roomBy(c: Pick<Contract, 'meetingSpace'>, provider: MeetingRoomProvider): MeetingRoomBy {
  return provider === 'google' || c.meetingSpace ? 'sua' : 'tutor';
}
