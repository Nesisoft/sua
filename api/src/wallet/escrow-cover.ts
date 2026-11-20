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
  return holdPeriodContains(hold, day) && hold.releasedMinor + hold.refundedMinor < hold.amountMinor;
}

/**
 * Does this hold's PERIOD contain `day`, ignoring what is left in it?
 *
 * Separate from `holdCovers` because reserving money has to reason about a hold
 * whose balance it is itself consuming: "could this hold ever have paid for that
 * day" is a question about the period alone.
 */
export function holdPeriodContains(hold: EscrowHold, day: string): boolean {
  return (
    (!hold.periodStart || hold.periodStart <= day) && (!hold.periodEnd || day < hold.periodEnd)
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

/** One unsettled session's claim on escrow: the day it falls on, and what it will draw. */
export interface EscrowDraw {
  day: string;
  minor: number;
}

/**
 * How much of each hold is already spoken for by work that has not settled yet.
 *
 * Periods overlap in normal operation — carrying credit forward EXTENDS an old
 * hold over the new month — and settlement walks them in `orderHolds` order,
 * taking the first with any balance left and spilling the next lesson into the
 * hold behind it. So a reserve cannot simply charge every session to the first
 * hold that covers its day: the overflow is real money the holds behind it will
 * pay, and treating them as spare hands the family escrow the tutor has already
 * earned.
 *
 * Demand therefore cascades: take what each covering hold can still give, carry
 * the remainder to the next.
 *
 * A draw that NO hold's period covers — a lesson delivered in a month the family
 * never funded — then falls to a second pass over surplus left in EARLIER,
 * finished periods. That surplus can be stretched forward to pay for it
 * (`carryForward` is the existing mechanism, and monthly funding already does
 * exactly this), so treating it as loose would hand the family money owed for a
 * lesson their tutor actually taught. Refunding a family while the tutor goes
 * unpaid for delivered work is the one outcome neither side would call fair
 * (decision 2026-09: surplus pays delivered work first, the true remainder is
 * refunded).
 *
 * Forward-only, deliberately: money from a period that has ENDED is spare and
 * can flow on to a later lesson, but a LATER period's money is still backing
 * lessons that have not happened yet and must not be pulled backwards.
 *
 * Pure, so both the cancellation refund and the parent's surplus refund ask this
 * one question the same way.
 */
export function reserveByHold(holds: EscrowHold[], draws: EscrowDraw[]): Map<string, number> {
  return planReserve(holds, draws).reserved;
}

/** What a reserve worked out, including the carry-forward it depends on. */
export interface ReservePlan {
  /** Minor units of each hold spoken for by work that has not settled yet. */
  reserved: Map<string, number>;
  /**
   * The latest day funded ONLY by stretching a finished period forward, or null
   * if no draw needed that. A hold's period has to actually be moved this far
   * for settlement to reach the money — the reserve alone just stops it being
   * refunded (`EscrowService.coverDeliveredWork`).
   */
  stretchedThrough: string | null;
  /**
   * Demand no hold can meet, per draw: the part of each lesson that escrow is
   * short of, on the day it falls. Empty when everything is covered.
   *
   * This is the per-MONTH answer `shortfallMinor` only ever gave as one total:
   * grouped by month it says which month a family still owes for, which is
   * what they can be asked to pay (decision 2026-11, 1C).
   */
  unmet: EscrowDraw[];
}

export function planReserve(holds: EscrowHold[], draws: EscrowDraw[]): ReservePlan {
  const ordered = orderHolds(holds);
  const capacity = new Map<string, number>(
    ordered.map((h) => [h.id, Math.max(0, h.amountMinor - h.releasedMinor - h.refundedMinor)]),
  );
  const reserved = new Map<string, number>();
  const unmetDraws: EscrowDraw[] = [];
  let stretchedThrough: string | null = null;

  const take = (h: EscrowHold, unmet: number): number => {
    const left = capacity.get(h.id) ?? 0;
    if (left <= 0) return 0;
    const took = Math.min(left, unmet);
    capacity.set(h.id, left - took);
    reserved.set(h.id, (reserved.get(h.id) ?? 0) + took);
    return took;
  };

  // Oldest first: the order settlement itself works through them, and the only
  // one that is stable when capacity is tight enough for the order to matter.
  for (const draw of [...draws].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) {
    let unmet = draw.minor;
    for (const h of ordered) {
      if (unmet <= 0) break;
      if (!holdPeriodContains(h, draw.day)) continue;
      unmet -= take(h, unmet);
    }
    if (unmet <= 0) continue;

    // Nothing covering this day can pay for it. Surplus in a period that has
    // already finished can be carried forward onto it — but ONLY if it covers
    // the lesson in full. `allocateForSession` refuses to pay a session out of
    // escrow that is short of its value, so a partial reserve would settle
    // nobody: the tutor still cannot be paid and the family no longer gets the
    // money back. All-or-nothing is what keeps this from stranding it.
    const stretchable = ordered.filter((h) => canStretchTo(h, draw.day));
    const spare = stretchable.reduce((sum, h) => sum + (capacity.get(h.id) ?? 0), 0);
    if (spare < unmet) {
      unmetDraws.push({ day: draw.day, minor: unmet });
      continue;
    }
    for (const h of stretchable) {
      if (unmet <= 0) break;
      unmet -= take(h, unmet);
    }
    if (!stretchedThrough || draw.day > stretchedThrough) stretchedThrough = draw.day;
  }

  return { reserved, stretchedThrough, unmet: unmetDraws };
}

/**
 * Could this hold's surplus be carried forward onto `day`?
 *
 * True for a hold whose period ended on or before that day — its own lessons are
 * behind it, so what is left can back a later one. Expressed against the DAY
 * rather than "today" on purpose: it is a fact about the two periods, so it
 * cannot drift with the clock or with who is asking.
 */
export function canStretchTo(hold: EscrowHold, day: string): boolean {
  return !!hold.periodEnd && hold.periodEnd <= day;
}

/**
 * The day after `day`, as 'YYYY-MM-DD'.
 *
 * A hold's `period_end` is EXCLUSIVE (`day < periodEnd`), so covering a given
 * day means reaching the one after it. Built through `Date.UTC` so it cannot
 * drift a day in a timezone behind UTC — the same hazard the billing screens
 * avoid by parsing these strings by hand.
 */
export function nextDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** What a hold could still be refunded or carried forward, after that reserve. */
export function spareMinor(hold: EscrowHold, reserved: Map<string, number>): number {
  return Math.max(
    0,
    hold.amountMinor - hold.releasedMinor - hold.refundedMinor - (reserved.get(hold.id) ?? 0),
  );
}

/** What one month still owes, after any loose credit has been applied to it. */
export interface MonthOwed {
  /** 'YYYY-MM' */
  period: string;
  /** Lessons in this month that escrow cannot pay for, in full or in part. */
  unmetMinor: number;
  /** Credit from finished months put towards it. */
  creditAppliedMinor: number;
  /** What the family still has to pay for this month. */
  outstandingMinor: number;
}

/**
 * What each month still owes, oldest first, once the family's loose credit has
 * been applied.
 *
 * Credit is money left in a hold whose period has ended — a lesson that never
 * happened, say. It goes to the OLDEST unpaid month first, so the same money is
 * never counted against two months at once.
 *
 * Takes the plan rather than building one, so the caller decides which lessons
 * are in it (the lessons still to come in the month being paid for, as well as
 * work already delivered) and the answer is about exactly those.
 */
export function owedByMonth(
  plan: ReservePlan,
  holds: EscrowHold[],
  today: string,
): { months: MonthOwed[]; creditLeftMinor: number } {
  const unmetByMonth = new Map<string, number>();
  for (const draw of plan.unmet) {
    const period = draw.day.slice(0, 7);
    unmetByMonth.set(period, (unmetByMonth.get(period) ?? 0) + draw.minor);
  }
  let credit = holds
    .filter((h) => !!h.periodEnd && h.periodEnd <= today)
    .reduce((sum, h) => sum + spareMinor(h, plan.reserved), 0);

  const months: MonthOwed[] = [];
  for (const period of [...unmetByMonth.keys()].sort()) {
    const unmetMinor = unmetByMonth.get(period) ?? 0;
    const creditAppliedMinor = Math.min(credit, unmetMinor);
    credit -= creditAppliedMinor;
    months.push({ period, unmetMinor, creditAppliedMinor, outstandingMinor: unmetMinor - creditAppliedMinor });
  }
  return { months, creditLeftMinor: credit };
}
