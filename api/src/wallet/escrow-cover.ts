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

/**
 * Deterministic hold order, oldest period first.
 *
 * `pickCoveringHold` returns the FIRST covering hold, and the queries that feed
 * it are unordered — so Postgres may hand back a different order on two reads of
 * the same rows. Anything that reasons about which hold will pay a session (a
 * cancellation reserving money against it, say) must therefore sort first, or it
 * can protect one hold while settlement later draws from another.
 *
 * A null period sorts first: it is an open-ended hold and covers every day.
 */
export function orderHolds(holds: EscrowHold[]): EscrowHold[] {
  return [...holds].sort((a, b) => {
    const ap = a.periodStart ?? '';
    const bp = b.periodStart ?? '';
    if (ap !== bp) return ap < bp ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
