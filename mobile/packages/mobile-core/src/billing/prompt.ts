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
export type BillingUrgency =
  | 'paused'
  | 'next_unpaid'
  | 'overdue'
  | 'earlier_balance'
  | 'unpaid_sessions'
  | 'due'
  | 'none';

/**
 * How far ahead a lesson that is not paid for becomes the thing to say. Every
 * lesson is paid for before it happens (decision 2026-11): one still unpaid at
 * `callOffAt` is called off, so the warning has to land while there is time.
 */
export const NEXT_LESSON_WARNING_MS = 48 * 3_600_000;

/** The call-off time has come and gone (the sweep has not reached it yet). */
function cutoffPassed(item: ContractEscrowDto, now: Date): boolean {
  return !!item.callOffAt && new Date(item.callOffAt).getTime() <= now.getTime();
}

/** The next lesson is not paid for and is called off soon if it stays that way. */
function nextLessonAtRisk(item: ContractEscrowDto, now: Date): boolean {
  if (item.nextLessonPaid !== false || !item.callOffAt) return false;
  const left = new Date(item.callOffAt).getTime() - now.getTime();
  return Number.isFinite(left) && left <= NEXT_LESSON_WARNING_MS;
}

export interface BillingPrompt {
  urgency: Exclude<BillingUrgency, 'none'>;
  /** The arrangement to act on — worst first. */
  item: ContractEscrowDto;
  /** What the Pay button charges. 0 only when credit covers it and just needs applying. */
  amountMinor: number;
  /** 'YYYY-MM' of an EARLIER month being settled; absent for this month. */
  period?: string;
  /**
   * What "Pay half now" charges — set only when the month can be split: no
   * payment made for it yet, and half pays for at least the next lesson
   * (decision 2026-11). Never for an earlier month's balance.
   */
  halfMinor?: number;
  /** Part of the month is paid: the button pays the rest. */
  rest?: boolean;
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

/** Ranks one arrangement's month to pay. Lower is more urgent. */
export function billingUrgency(item: ContractEscrowDto, now: Date = new Date()): BillingUrgency {
  if (item.paused) return 'paused';
  // Nothing left to pay this month (credit, or paid already): say nothing.
  if (amountDue(item) <= 0) return 'none';
  if (nextLessonAtRisk(item, now)) return 'next_unpaid';
  if (item.overdue) return 'overdue';
  if (item.unfundedSessions > 0) return 'unpaid_sessions';
  if (!item.funded) return 'due';
  return 'none';
}

const ORDER: BillingUrgency[] = [
  'paused',
  'next_unpaid',
  'overdue',
  'earlier_balance',
  'unpaid_sessions',
  'due',
  'none',
];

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
  halfMinor?: number;
  rest?: boolean;
}

/**
 * Everything a parent could be asked to pay, one entry per payment: this month
 * for each arrangement, and each earlier month still owing for lessons already
 * taught (decision 2026-11, 1C). Each earlier month is its own payment so its
 * money lands in that month.
 */
function asksFor(items: ContractEscrowDto[], now: Date): Ask[] {
  const asks: Ask[] = [];
  for (const item of items) {
    const urgency = billingUrgency(item, now);
    if (urgency !== 'none') {
      const amountMinor = Math.max(0, amountDue(item));
      const half = item.halfMinor;
      asks.push({
        urgency,
        item,
        amountMinor,
        // Offered only while the server says it is, and only when it is less
        // than the whole: a half equal to the bill is not a choice.
        ...(typeof half === 'number' && half > 0 && half < amountMinor ? { halfMinor: half } : {}),
        ...(item.paidInPart && amountMinor > 0 ? { rest: true } : {}),
      });
    }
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
 * A deadline as "1:00pm on 12 Sep", or "1:00pm today" / "1:00pm tomorrow".
 *
 * Read in UTC on purpose: that is Ghana's time all year (no daylight saving),
 * and every user is in Ghana — the same reason the server's notifications name
 * Africa/Accra. Reading the device zone instead would print a different hour on
 * a phone set to anything else.
 */
export function formatDeadline(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const h = at.getUTCHours();
  const clock = `${h % 12 === 0 ? 12 : h % 12}:${String(at.getUTCMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
  const day = at.toISOString().slice(0, 10);
  if (day === now.toISOString().slice(0, 10)) return `${clock} today`;
  if (day === new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10)) return `${clock} tomorrow`;
  return `${clock} on ${formatDueDate(day)}`;
}

/**
 * The single most urgent thing to say, or null when nothing is owed.
 * `money` is injected so this file never imports React Native.
 */
export function billingPrompt(
  items: ContractEscrowDto[] | undefined,
  money: MoneyFormatter,
  now: Date = new Date(),
): BillingPrompt | null {
  const asks = asksFor(items ?? [], now);
  if (asks.length === 0) return null;

  const sorted = [...asks].sort(
    (a, b) => ORDER.indexOf(a.urgency) - ORDER.indexOf(b.urgency) || b.amountMinor - a.amountMinor,
  );
  const { item, urgency, amountMinor, period, halfMinor, rest } = sorted[0]!;
  const who = item.wardNames?.length ? item.wardNames.join(' & ') : 'your child';
  const amount = money(amountMinor, item.currency);
  const by = formatDueDate(item.dueOn);
  const month = period ? (monthName(period) ?? 'an earlier month') : '';

  const ends = formatDueDate(item.endsOn);
  const restFrom = formatDueDate(item.firstUncoveredAt);
  // Past the cut-off but not yet swept (it runs every few minutes): there is no
  // deadline left to name, only "now".
  const callOff = cutoffPassed(item, now) ? null : formatDeadline(item.callOffAt, now);
  const copy: Record<BillingPrompt['urgency'], { title: string; detail: string }> = {
    paused:
      amountMinor > 0
        ? {
            title: 'Lessons are off until you pay',
            detail: `${who}'s lessons aren't going ahead because they haven't been paid for. Pay ${amount} and the next one goes ahead.${ends ? ` If nothing is paid by ${ends}, the arrangement ends.` : ''}`,
          }
        : {
            // Credit covers the month but has not been applied to it yet.
            title: 'Lessons are off for now',
            detail: `Your credit covers this month. Apply it so ${who}'s next lesson goes ahead.`,
          },
    next_unpaid: {
      title: `Pay ${amount} for ${who}'s next lesson`,
      detail: callOff
        ? `Lessons only go ahead once they're paid for. If it isn't paid by ${callOff}, the lesson is called off.`
        : cutoffPassed(item, now)
          ? `It's about to be called off because it isn't paid for. Pay now for the next one to go ahead.`
          : `Lessons only go ahead once they're paid for — pay before the next one.`,
    },
    earlier_balance: {
      title: `${amount} still owed for ${month}`,
      detail: `Some of ${who}'s ${month} lessons were taught but aren't fully paid for. Your tutor is paid for them once you settle this.`,
    },
    overdue: {
      title: `${amount} is overdue`,
      detail: `This month's lessons for ${who} aren't paid for yet. Lessons only go ahead once they're paid for.`,
    },
    unpaid_sessions: {
      title: `${amount} due for ${monthName(item.period) ?? 'this month'}`,
      detail:
        item.unfundedSessions === 1
          ? `1 lesson was taught before it was paid for. New lessons only go ahead once they're paid for.`
          : `${item.unfundedSessions} lessons were taught before they were paid for. New lessons only go ahead once they're paid for.`,
    },
    due: rest
      ? {
          // The rest of a month paid in two halves: due a few days before the
          // first lesson the first payment does not reach.
          title: `${amount} left to pay for ${monthName(item.period) ?? 'this month'}`,
          detail: by
            ? `Pay by ${by}${restFrom ? ` — ${who}'s lessons from ${restFrom} go ahead once it's in` : ''}.`
            : `Lessons only go ahead once they're paid for — pay the rest before the next one.`,
        }
      : {
          title: `${amount} due for ${monthName(item.period) ?? 'this month'}`,
          detail: by
            ? `Pay by ${by} so ${who}'s lessons go ahead.`
            : `Lessons only go ahead once they're paid for — pay for ${who}'s lessons this month.`,
        },
  };

  return {
    urgency,
    item,
    amountMinor,
    ...(period ? { period } : {}),
    ...(halfMinor ? { halfMinor } : {}),
    ...(rest ? { rest } : {}),
    ...copy[urgency],
    alsoDue: asks.length - 1,
    totalDueMinor: asks.reduce((sum, a) => sum + a.amountMinor, 0),
  };
}

// --- the tutor's side of the same month --------------------------------------

/**
 * What a TUTOR needs to be told about a family's payments.
 *
 * Every lesson is paid for before it happens (decision 2026-11), so what matters
 * to a tutor is whether their NEXT lesson is going ahead: one still unpaid near
 * its start is called off, and they must know before they set off. Nothing
 * further out is surfaced — a month that is merely due is the family's own
 * business and costs the tutor nothing.
 *
 * Deliberately NOT the parent's prompt with different words. A tutor cannot pay
 * this, so there is no CTA to give them.
 */
export type TutorBillingUrgency = 'paused' | 'next_unpaid' | 'unpaid_work' | 'none';

export interface TutorBillingPrompt {
  urgency: Exclude<TutorBillingUrgency, 'none'>;
  item: ContractEscrowDto;
  title: string;
  detail: string;
  /** How many OTHER arrangements also need the tutor's attention. */
  alsoAffected: number;
  /** What the tutor taught before it was paid for, across every arrangement. */
  totalUnpaidMinor: number;
}

export function tutorBillingUrgency(item: ContractEscrowDto, now: Date = new Date()): TutorBillingUrgency {
  if (item.paused) return 'paused';
  if (nextLessonAtRisk(item, now)) return 'next_unpaid';
  // Work taught before the paid-before rule, still unpaid.
  if (item.unfundedSessions > 0) return 'unpaid_work';
  return 'none';
}

const TUTOR_ORDER: TutorBillingUrgency[] = ['paused', 'next_unpaid', 'unpaid_work', 'none'];

/** The single most urgent thing to tell the tutor, or null when there is nothing. */
export function tutorBillingPrompt(
  items: ContractEscrowDto[] | undefined,
  money: MoneyFormatter,
  now: Date = new Date(),
): TutorBillingPrompt | null {
  const affected = (items ?? []).filter((i) => tutorBillingUrgency(i, now) !== 'none');
  if (affected.length === 0) return null;

  const sorted = [...affected].sort(
    (a, b) =>
      TUTOR_ORDER.indexOf(tutorBillingUrgency(a, now)) - TUTOR_ORDER.indexOf(tutorBillingUrgency(b, now)) ||
      b.unfundedMinor - a.unfundedMinor,
  );
  const item = sorted[0]!;
  const urgency = tutorBillingUrgency(item, now) as TutorBillingPrompt['urgency'];
  const who = item.counterpartName ?? 'this family';
  const n = item.unfundedSessions;
  const lessons = `${n} ${n === 1 ? 'lesson' : 'lessons'}`;
  const worth = money(item.unfundedMinor, item.currency);
  const ends = formatDueDate(item.endsOn);
  const callOff = cutoffPassed(item, now) ? null : formatDeadline(item.callOffAt, now);

  const copy: Record<TutorBillingPrompt['urgency'], { title: string; detail: string }> = {
    paused: {
      title: `Lessons with ${who} are off for now`,
      detail: `${who} hasn't paid, so lessons are called off until they do — please don't travel to them.${ends ? ` If nothing is paid by ${ends}, the arrangement ends.` : ''} You're paid for everything you've already taught.`,
    },
    next_unpaid: {
      title: `Your next lesson with ${who} isn't paid for yet`,
      detail: callOff
        ? `If it isn't paid by ${callOff}, it's called off and we'll tell you before you need to set off.`
        : cutoffPassed(item, now)
          ? `It's about to be called off because it isn't paid for — please don't set off unless we tell you it's paid.`
          : `If it isn't paid for in time, it's called off and we'll tell you before you need to set off.`,
    },
    unpaid_work: {
      title: `${lessons} taught unpaid`,
      detail: `${who} hasn't paid for ${n === 1 ? 'a lesson' : 'lessons'} you taught. You'll be paid the ${worth} when they do.`,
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
