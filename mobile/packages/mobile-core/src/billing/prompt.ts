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
export type BillingUrgency = 'paused' | 'overdue' | 'unpaid_sessions' | 'due' | 'none';

export interface BillingPrompt {
  urgency: Exclude<BillingUrgency, 'none'>;
  /** The arrangement to act on — worst first. */
  item: ContractEscrowDto;
  title: string;
  detail: string;
  /** How many other arrangements also need paying. */
  alsoDue: number;
  /** Total owed across every arrangement, for the "N others" line. */
  totalDueMinor: number;
}

/** Ranks one arrangement. Lower is more urgent. */
export function billingUrgency(item: ContractEscrowDto): BillingUrgency {
  if (item.paused) return 'paused';
  if (item.overdue) return 'overdue';
  if (item.unfundedSessions > 0) return 'unpaid_sessions';
  if (!item.funded && item.dueMinor > 0) return 'due';
  return 'none';
}

const ORDER: BillingUrgency[] = ['paused', 'overdue', 'unpaid_sessions', 'due', 'none'];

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
  const owing = (items ?? []).filter((i) => billingUrgency(i) !== 'none');
  if (owing.length === 0) return null;

  const sorted = [...owing].sort(
    (a, b) => ORDER.indexOf(billingUrgency(a)) - ORDER.indexOf(billingUrgency(b)) || b.dueMinor - a.dueMinor,
  );
  const item = sorted[0]!;
  const urgency = billingUrgency(item) as BillingPrompt['urgency'];
  const who = item.wardNames?.length ? item.wardNames.join(' & ') : 'your child';
  const amount = money(item.dueMinor, item.currency);
  const by = formatDueDate(item.dueOn);

  const copy: Record<BillingPrompt['urgency'], { title: string; detail: string }> = {
    paused: {
      title: 'Lessons are paused until you pay',
      detail: `${who}'s lessons won't run until this month is paid. Pay ${amount} to resume them.`,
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
    ...copy[urgency],
    alsoDue: owing.length - 1,
    totalDueMinor: owing.reduce((sum, i) => sum + i.dueMinor, 0),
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
