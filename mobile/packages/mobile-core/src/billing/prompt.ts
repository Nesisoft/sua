import type { ContractEscrowDto } from '@sua/shared';

/**
 * What a parent needs to be TOLD about money, in the order it matters.
 *
 * Sua bills monthly in advance, but nothing on any screen ever said so: funding
 * lived behind Wallet → a booking → its detail, and the only nudge was a
 * notification that is easy to miss. A parent could not answer "do I owe
 * anything, and by when?" without opening each arrangement in turn.
 *
 * Pure, so it is unit-tested and both the card and any future surface agree.
 */
export type BillingUrgency = 'paused' | 'overdue' | 'earlier_balance' | 'unpaid_sessions' | 'due' | 'none';

export interface BillingPrompt {
  urgency: Exclude<BillingUrgency, 'none'>;
  /** The arrangement to act on — worst first. */
  item: ContractEscrowDto;
  /** What the Pay button charges. 0 only when credit covers it and just needs applying. */
  amountMinor: number;
  /** 'YYYY-MM' of an EARLIER month being settled; absent for this month. */
  period?: string;
  title: string;
  detail: string;
  /** How many other payments are also due, across every arrangement. */
  alsoDue: number;
  /** Total owed across every payment, for the "N others" line. */
  totalDueMinor: number;
}

/**
 * What is still to pay for this month.
 *
 * `outstandingMinor` counts every way money reaches the month (paid, carried
 * forward as credit, lessons no longer happening). Showing the month's whole
 * bill instead told a family who had paid part of it — or had credit — that
 * they owed all of it, and the Pay button charged it again. Falls back to the
 * bill only against an older API that does not send it.
 */
export function amountDue(item: ContractEscrowDto): number {
  return item.outstandingMinor ?? item.dueMinor;
}

/** Ranks one arrangement's CURRENT month. Lower is more urgent. */
export function billingUrgency(item: ContractEscrowDto): BillingUrgency {
  if (item.paused) return 'paused';
  // Nothing left to pay this month (credit, or paid already): say nothing.
  if (amountDue(item) <= 0) return 'none';
  if (item.overdue) return 'overdue';
  if (item.unfundedSessions > 0) return 'unpaid_sessions';
  if (!item.funded) return 'due';
  return 'none';
}

const ORDER: BillingUrgency[] = ['paused', 'overdue', 'earlier_balance', 'unpaid_sessions', 'due', 'none'];

const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** 'YYYY-MM' → "October". Parsed by hand, like `formatDueDate`, so it cannot drift a month. */
export function monthName(period: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  return m ? (FULL_MONTHS[Number(m[2]) - 1] ?? null) : null;
}

interface Ask {
  urgency: Exclude<BillingUrgency, 'none'>;
  item: ContractEscrowDto;
  amountMinor: number;
  period?: string;
}

/**
 * Everything a parent could be asked to pay, one entry per payment: this month
 * for each arrangement, and each earlier month still owing for lessons already
 * taught (decision 2026-11, 1C). Each earlier month is its own payment so its
 * money lands in that month.
 */
function asksFor(items: ContractEscrowDto[]): Ask[] {
  const asks: Ask[] = [];
  for (const item of items) {
    const urgency = billingUrgency(item);
    if (urgency !== 'none') asks.push({ urgency, item, amountMinor: Math.max(0, amountDue(item)) });
    for (const balance of item.earlierBalances ?? []) {
      if (balance.amountMinor > 0) {
        asks.push({ urgency: 'earlier_balance', item, amountMinor: balance.amountMinor, period: balance.period });
      }
    }
  }
  return asks;
}

/** `GH₵1,234.00` → the caller passes its own formatter so this stays RN-free. */
export type MoneyFormatter = (minor: number, currency?: string) => string;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A due day as "12 Sep" — day first, the Ghanaian convention.
 *
 * Parsed from the YYYY-MM-DD parts rather than through `new Date()`:
 * `new Date('2026-09-12')` is UTC midnight, so rendering it in any timezone
 * behind UTC shows the previous day — and a payment deadline is exactly the kind
 * of thing that must not drift. Also keeps the output independent of the device
 * locale, which otherwise flips it to "Sep 12".
 */
export function formatDueDate(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month}` : null;
}

/**
 * The single most urgent thing to say, or null when nothing is owed.
 * `money` is injected so this file never imports React Native.
 */
export function billingPrompt(
  items: ContractEscrowDto[] | undefined,
  money: MoneyFormatter,
): BillingPrompt | null {
  const asks = asksFor(items ?? []);
  if (asks.length === 0) return null;

  const sorted = [...asks].sort(
    (a, b) => ORDER.indexOf(a.urgency) - ORDER.indexOf(b.urgency) || b.amountMinor - a.amountMinor,
  );
  const { item, urgency, amountMinor, period } = sorted[0]!;
  const who = item.wardNames?.length ? item.wardNames.join(' & ') : 'your child';
  const amount = money(amountMinor, item.currency);
  const by = formatDueDate(item.dueOn);
  const month = period ? (monthName(period) ?? 'an earlier month') : '';

  const copy: Record<BillingPrompt['urgency'], { title: string; detail: string }> = {
    paused:
      amountMinor > 0
        ? {
            title: 'Lessons are paused until you pay',
            detail: `${who}'s lessons won't run until this month is paid. Pay ${amount} to resume them.`,
          }
        : {
            // Credit covers the month but has not been applied to it yet.
            title: 'Lessons are paused',
            detail: `Your credit covers this month. Apply it to resume ${who}'s lessons.`,
          },
    earlier_balance: {
      title: `${amount} still owed for ${month}`,
      detail: `Some of ${who}'s ${month} lessons were taught but aren't fully paid for. Your tutor is paid for them once you settle this.`,
    },
    overdue: {
      title: `${amount} is overdue`,
      detail: `This month's lessons for ${who} aren't paid for yet. Pay now so they keep running.`,
    },
    unpaid_sessions: {
      title: `${amount} due for this month`,
      detail:
        item.unfundedSessions === 1
          ? `1 lesson has already been taught unpaid. Lessons keep running for a short while, then pause.`
          : `${item.unfundedSessions} lessons have already been taught unpaid. Lessons keep running for a short while, then pause.`,
    },
    due: {
      title: `${amount} due for this month`,
      detail: by
        ? `Pay by ${by} so ${who}'s lessons aren't interrupted.`
        : `Pay for ${who}'s lessons this month so they aren't interrupted.`,
    },
  };

  return {
    urgency,
    item,
    amountMinor,
    ...(period ? { period } : {}),
    ...copy[urgency],
    alsoDue: asks.length - 1,
    totalDueMinor: asks.reduce((sum, a) => sum + a.amountMinor, 0),
  };
}

// --- the tutor's side of the same month --------------------------------------

/**
 * What a TUTOR needs to be told about an unpaid month.
 *
 * `GET /me/escrow` has always served both parties, but the only surface built on
 * it was the parent's "pay now" card — so the tutor, who is the one actually
 * carrying the exposure, learned nothing until the cap tripped and their
 * upcoming lessons were cancelled out from under them. They had already taught
 * the unpaid ones by then.
 *
 * Deliberately NOT the parent's prompt with different words. A tutor cannot pay
 * this, so there is no CTA to give them; what they need is how much unpaid work
 * they are carrying and when lessons stop.
 */
export type TutorBillingUrgency = 'paused' | 'at_risk' | 'unpaid_work' | 'none';

export interface TutorBillingPrompt {
  urgency: Exclude<TutorBillingUrgency, 'none'>;
  item: ContractEscrowDto;
  title: string;
  detail: string;
  /** How many OTHER arrangements are also unpaid. */
  alsoAffected: number;
  /** What the tutor has taught unpaid across every arrangement. */
  totalUnpaidMinor: number;
}

/**
 * Only two things reach the tutor: work they have delivered unpaid, and lessons
 * that have stopped.
 *
 * A month that is merely due, or even overdue, with nothing delivered against it
 * is the family's own business and costs the tutor nothing — surfacing it would
 * tell a tutor their client is late on a bill they have no part in, which is
 * friction bought for no benefit. The moment an unpaid lesson has actually been
 * TAUGHT, it is the tutor's business.
 */
export function tutorBillingUrgency(item: ContractEscrowDto): TutorBillingUrgency {
  if (item.paused) return 'paused';
  if (item.unfundedSessions <= 0) return 'none';
  // The cap is per contract (it scales with that contract's weekly cadence), so
  // "one lesson left" is only meaningful against this row's own number.
  return item.unfundedSessions >= item.exposureCapSessions - 1 ? 'at_risk' : 'unpaid_work';
}

const TUTOR_ORDER: TutorBillingUrgency[] = ['paused', 'at_risk', 'unpaid_work', 'none'];

/** The single most urgent thing to tell the tutor, or null when there is nothing. */
export function tutorBillingPrompt(
  items: ContractEscrowDto[] | undefined,
  money: MoneyFormatter,
): TutorBillingPrompt | null {
  const affected = (items ?? []).filter((i) => tutorBillingUrgency(i) !== 'none');
  if (affected.length === 0) return null;

  const sorted = [...affected].sort(
    (a, b) =>
      TUTOR_ORDER.indexOf(tutorBillingUrgency(a)) - TUTOR_ORDER.indexOf(tutorBillingUrgency(b)) ||
      b.unfundedMinor - a.unfundedMinor,
  );
  const item = sorted[0]!;
  const urgency = tutorBillingUrgency(item) as TutorBillingPrompt['urgency'];
  const who = item.counterpartName ?? 'this family';
  const n = item.unfundedSessions;
  const lessons = `${n} ${n === 1 ? 'lesson' : 'lessons'}`;
  const worth = money(item.unfundedMinor, item.currency);

  const copy: Record<TutorBillingPrompt['urgency'], { title: string; detail: string }> = {
    paused: {
      title: 'These lessons are paused',
      detail: `${who} hasn't paid for this month, so upcoming lessons are on hold until they do. You'll still be paid for everything you've already taught.`,
    },
    at_risk: {
      title: `${lessons} taught unpaid`,
      detail: `${who} hasn't paid for this month. Upcoming lessons pause at ${item.exposureCapSessions}, so they may stop shortly. You'll be paid the ${worth} once it's settled.`,
    },
    unpaid_work: {
      title: `${lessons} taught unpaid`,
      detail: `${who} hasn't paid for this month yet. You'll be paid the ${worth} when they do — lessons carry on for now.`,
    },
  };

  return {
    urgency,
    item,
    ...copy[urgency],
    alsoAffected: affected.length - 1,
    totalUnpaidMinor: affected.reduce((sum, i) => sum + i.unfundedMinor, 0),
  };
}
