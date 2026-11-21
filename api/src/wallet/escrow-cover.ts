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
 * Deterministic hold order: the hold whose period ENDS soonest first.
 *
 * Every question about which hold pays which lesson walks holds in this order —
 * the plan below, settlement (which takes exactly what the plan gives it), the
 * refunds' reserve and the full-refund draw. Queries return rows unordered, so
 * without one fixed order two reads of the same rows could disagree about
 * which hold a lesson draws from.
 *
 * Soonest-ending first, because a hold that ends sooner can back fewer of the
 * lessons still to come. Take October's money (extended to December) before
 * November's month-only hold for a November lesson, and a December lesson finds
 * nothing left: October's was spent on a lesson November's could have paid.
 * Drawing from the hold with the least future left is what lets every lesson
 * that CAN be paid for be paid for.
 *
 * Ties (the usual case: carrying credit forward stretches an old hold to the
 * same month end as the new month's own) go to the older period, then the id.
 * A null end is open-ended and sorts last; a null start sorts first among ties.
 */
export function orderHolds(holds: EscrowHold[]): EscrowHold[] {
  return [...holds].sort((a, b) => {
    // '~' sorts after every digit, so an open-ended hold comes last.
    const ae = a.periodEnd ?? '~';
    const be = b.periodEnd ?? '~';
    if (ae !== be) return ae < be ? -1 : 1;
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
  /** The session's id. Needed to read this draw's share back out of a plan. */
  id?: string;
  /** Its scheduled start (ISO), to order two lessons on the same day. */
  at?: string;
}

/** Part of one draw, taken from one hold. */
export interface PlannedPart {
  holdId: string;
  minor: number;
  /**
   * True when this comes from a FINISHED period stretched forward onto the
   * lesson. Settlement can only take it once the hold's period has actually
   * moved over the lesson's day (`carryForward`, `coverDeliveredWork`).
   */
  stretched: boolean;
}

/**
 * The order lessons get their claim on the money: earlier lessons first.
 *
 * Fixed by the lesson, never by who is asking. Settling a lesson builds the
 * plan with that lesson in it, so if a tie between two lessons on the same day
 * went to whichever came first in the list, each would reserve the money for
 * the other when it was settled, and neither would ever be paid.
 */
function drawOrder(a: EscrowDraw, b: EscrowDraw): number {
  if (a.day !== b.day) return a.day < b.day ? -1 : 1;
  const at = a.at ?? '';
  const bt = b.at ?? '';
  if (at !== bt) return at < bt ? -1 : 1;
  const ai = a.id ?? '';
  const bi = b.id ?? '';
  return ai < bi ? -1 : ai > bi ? 1 : 0;
}

/**
 * How much of each hold is already spoken for by work that has not settled yet.
 *
 * Periods overlap in normal operation — carrying credit forward EXTENDS an old
 * hold over the new month — so a lesson's day can be covered by more than one
 * hold, and one hold can hold less than a lesson. A reserve therefore cannot
 * simply charge every session to the first hold that covers its day: the
 * overflow is real money the holds behind it will pay, and treating them as
 * spare hands the family escrow the tutor has already earned.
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
  /**
   * Which holds each draw with an `id` is given, and how much from each.
   *
   * Settlement takes exactly this (`EscrowService.allocateForSession`), so what
   * a lesson is paid out of and what every refund holds back for it are the
   * same answer by construction. Before, settlement took the oldest money it
   * could find, and a later lesson could drain a hold an earlier, still
   * unsettled lesson depended on, which then never settled.
   */
  allocations: Map<string, PlannedPart[]>;
}

export function planReserve(holds: EscrowHold[], draws: EscrowDraw[]): ReservePlan {
  const ordered = orderHolds(holds);
  const capacity = new Map<string, number>(
    ordered.map((h) => [h.id, Math.max(0, h.amountMinor - h.releasedMinor - h.refundedMinor)]),
  );
  const reserved = new Map<string, number>();
  const unmetDraws: EscrowDraw[] = [];
  const allocations = new Map<string, PlannedPart[]>();
  let stretchedThrough: string | null = null;

  const take = (h: EscrowHold, unmet: number, draw: EscrowDraw, stretched: boolean): number => {
    const left = capacity.get(h.id) ?? 0;
    if (left <= 0) return 0;
    const took = Math.min(left, unmet);
    capacity.set(h.id, left - took);
    reserved.set(h.id, (reserved.get(h.id) ?? 0) + took);
    if (draw.id) {
      const parts = allocations.get(draw.id) ?? [];
      parts.push({ holdId: h.id, minor: took, stretched });
      allocations.set(draw.id, parts);
    }
    return took;
  };

  // Earlier lessons first: when money is short, the lesson taught first has the
  // first claim on it.
  for (const draw of [...draws].sort(drawOrder)) {
    let unmet = draw.minor;
    for (const h of ordered) {
      if (unmet <= 0) break;
      if (!holdPeriodContains(h, draw.day)) continue;
      unmet -= take(h, unmet, draw, false);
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
      // Keeps the draw's id: "is THIS lesson paid for" is asked of it
      // (`EscrowService.unpaidUpcoming`).
      unmetDraws.push({ ...draw, minor: unmet });
      continue;
    }
    for (const h of stretchable) {
      if (unmet <= 0) break;
      unmet -= take(h, unmet, draw, true);
    }
    if (!stretchedThrough || draw.day > stretchedThrough) stretchedThrough = draw.day;
  }

  return { reserved, stretchedThrough, unmet: unmetDraws, allocations };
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
