import type { EscrowHold } from '../database/entities';

/**
 * Does this hold still back a session on `day`?
 *
 * A hold covers its period (open-ended at either edge if the bound is null) and
 * must have money left after what has already been released or refunded.
 *
 * Pure, and deliberately shared: settlement asks "can I pay this session?" and
 * the escrow lifecycle asks "how much has this tutor delivered unpaid?" — those
 * must be the same question, or the two would disagree about which sessions are
 * funded.
 */
export function holdCovers(hold: EscrowHold, day: string): boolean {
  return (
    (!hold.periodStart || hold.periodStart <= day) &&
    (!hold.periodEnd || day < hold.periodEnd) &&
    hold.releasedMinor + hold.refundedMinor < hold.amountMinor
  );
}

/** The first hold covering `day`, or null. */
export function pickCoveringHold(holds: EscrowHold[], day: string): EscrowHold | null {
  return holds.find((h) => holdCovers(h, day)) ?? null;
}
