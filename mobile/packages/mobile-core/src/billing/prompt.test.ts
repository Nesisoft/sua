import type { ContractEscrowDto } from '@sua/shared';
import {
  billingPrompt,
  billingUrgency,
  formatDeadline,
  formatDueDate,
  monthName,
  tutorBillingPrompt,
  tutorBillingUrgency,
} from './prompt';

const money = (m: number) => `GH₵${(m / 100).toFixed(2)}`;

function item(over: Partial<ContractEscrowDto> = {}): ContractEscrowDto {
  return {
    contractId: 'c1',
    period: '2026-09',
    dueMinor: 120000,
    fundedMinor: 0,
    heldMinor: 0,
    currency: 'GHS',
    funded: false,
    dueOn: '2026-09-12',
    firstSessionOn: '2026-09-15',
    overdue: false,
    creditMinor: 0,
    unfundedSessions: 0,
    unfundedMinor: 0,
    contractStatus: 'active',
    paused: false,
    wardNames: ['Ama'],
    ...over,
  };
}

describe('billingUrgency', () => {
  it('says nothing when the month is paid', () => {
    expect(billingUrgency(item({ funded: true, dueMinor: 0 }))).toBe('none');
    expect(billingPrompt([item({ funded: true, dueMinor: 0 })], money)).toBeNull();
    expect(billingPrompt([], money)).toBeNull();
    expect(billingPrompt(undefined, money)).toBeNull();
  });

  it('ranks paused above overdue above unpaid-but-running above simply due', () => {
    expect(billingUrgency(item({ paused: true, overdue: true }))).toBe('paused');
    expect(billingUrgency(item({ overdue: true, unfundedSessions: 3 }))).toBe('overdue');
    expect(billingUrgency(item({ unfundedSessions: 1 }))).toBe('unpaid_sessions');
    expect(billingUrgency(item())).toBe('due');
  });
});

describe('billingPrompt', () => {
  it('leads with the amount and the deadline — the two things a parent needs', () => {
    const p = billingPrompt([item()], money)!;
    expect(p.urgency).toBe('due');
    expect(p.title).toContain('GH₵1200.00');
    expect(p.detail).toMatch(/12 Sep/);
    expect(p.detail).toContain('Ama');
  });

  it('surfaces the most urgent arrangement, and counts the rest', () => {
    const p = billingPrompt(
      [item({ contractId: 'a' }), item({ contractId: 'b', paused: true, dueMinor: 50000 })],
      money,
    )!;
    expect(p.item.contractId).toBe('b');
    expect(p.urgency).toBe('paused');
    expect(p.alsoDue).toBe(1);
    expect(p.totalDueMinor).toBe(170000);
  });

  it('says lessons taught before they were paid for, and that new ones need paying first', () => {
    const one = billingPrompt([item({ unfundedSessions: 1 })], money)!;
    expect(one.detail).toMatch(/^1 lesson was taught/);
    const many = billingPrompt([item({ unfundedSessions: 3 })], money)!;
    expect(many.detail).toMatch(/^3 lessons were taught/);
    expect(many.detail).toMatch(/only go ahead once they're paid for/);
  });

  it('names lessons being off as blocking, with the day the arrangement ends', () => {
    const p = billingPrompt([item({ paused: true, endsOn: '2026-10-03' })], money)!;
    expect(p.title).toMatch(/off until you pay/i);
    expect(p.detail).toMatch(/next one goes ahead/);
    expect(p.detail).toContain('3 Oct');
  });

  it('warns about an unpaid next lesson while there is still time to pay', () => {
    const now = new Date('2026-09-14T09:00:00Z');
    const soon = item({ nextLessonPaid: false, callOffAt: '2026-09-15T13:00:00Z' });
    expect(billingUrgency(soon, now)).toBe('next_unpaid');
    const p = billingPrompt([soon], money, now)!;
    expect(p.urgency).toBe('next_unpaid');
    expect(p.detail).toContain('1:00pm tomorrow');
    // Days away, it is simply due; paid for, nothing changes.
    expect(billingUrgency(item({ nextLessonPaid: false, callOffAt: '2026-09-20T13:00:00Z' }), now)).toBe('due');
    expect(billingUrgency(item({ nextLessonPaid: true, callOffAt: '2026-09-15T13:00:00Z' }), now)).toBe('due');
  });

  it('still reads sensibly with no ward name or no due date', () => {
    const p = billingPrompt([item({ wardNames: [], dueOn: null })], money)!;
    expect(p.detail).toContain('your child');
    expect(p.detail).not.toMatch(/null|Invalid/);
  });

  it('formats the deadline day-first and independent of device locale/timezone', () => {
    // Parsed from the string's parts: `new Date('2026-09-12')` is UTC midnight,
    // which renders as the 11th anywhere behind UTC.
    expect(formatDueDate('2026-09-12')).toBe('12 Sep');
    expect(formatDueDate('2026-01-01T00:00:00.000Z')).toBe('1 Jan');
    expect(formatDueDate(null)).toBeNull();
    expect(formatDueDate('not-a-date')).toBeNull();
    expect(formatDueDate('2026-13-01')).toBeNull();
  });

  it('only counts arrangements that actually owe something', () => {
    const p = billingPrompt([item(), item({ contractId: 'paid', funded: true, dueMinor: 0 })], money)!;
    expect(p.alsoDue).toBe(0);
  });

  // --- what is still owed, not the whole bill (decision 2026-11) --------------

  it('asks for what is still owed this month, not the whole bill', () => {
    // GH₵1200 of lessons, GH₵1000 of it already paid for (or carried forward).
    const p = billingPrompt([item({ outstandingMinor: 20000 })], money)!;
    expect(p.amountMinor).toBe(20000);
    expect(p.title).toContain('GH₵200.00');
    expect(p.title).not.toContain('GH₵1200.00');
    expect(p.period).toBeUndefined();
  });

  it('says nothing about a month that is covered, however it was paid', () => {
    expect(billingUrgency(item({ outstandingMinor: 0 }))).toBe('none');
    expect(billingPrompt([item({ outstandingMinor: 0 })], money)).toBeNull();
  });

  it('falls back to the bill against an older API that does not send what is owed', () => {
    expect(billingPrompt([item()], money)!.amountMinor).toBe(120000);
  });

  it("offers an earlier month's balance as its own payment, for that month", () => {
    const p = billingPrompt(
      [item({ outstandingMinor: 0, earlierBalances: [{ period: '2026-08', amountMinor: 5000 }] })],
      money,
    )!;
    expect(p.urgency).toBe('earlier_balance');
    expect(p.period).toBe('2026-08');
    expect(p.amountMinor).toBe(5000);
    expect(p.title).toBe('GH₵50.00 still owed for August');
    expect(p.detail).toContain('Ama');
    expect(p.detail).toMatch(/tutor is paid/);
  });

  it('puts an earlier balance after a pause or an overdue month, ahead of an ordinary one', () => {
    const balance = { earlierBalances: [{ period: '2026-08', amountMinor: 5000 }] };
    expect(billingPrompt([item({ ...balance, overdue: true })], money)!.urgency).toBe('overdue');
    expect(billingPrompt([item({ ...balance, paused: true })], money)!.urgency).toBe('paused');
    const p = billingPrompt([item({ ...balance })], money)!;
    expect(p.urgency).toBe('earlier_balance');
    // Two payments: the earlier balance and this month.
    expect(p.alsoDue).toBe(1);
    expect(p.totalDueMinor).toBe(125000);
  });

  it('never names a deadline that has already passed', () => {
    const now = new Date('2026-09-14T11:00:00Z');
    const late = item({ nextLessonPaid: false, callOffAt: '2026-09-14T10:00:00Z' });
    const p = billingPrompt([late], money, now)!;
    expect(p.urgency).toBe('next_unpaid');
    expect(p.detail).toMatch(/about to be called off/);
    expect(p.detail).not.toMatch(/10:00am/);
    expect(tutorBillingPrompt([late], money, now)?.detail).toMatch(/don't set off/);
  });

  it('reads a deadline in Ghana time, whatever the device is set to', () => {
    const now = new Date('2026-09-14T09:00:00Z');
    expect(formatDeadline('2026-09-14T00:05:00Z', now)).toBe('12:05am today');
    expect(formatDeadline('2026-09-15T13:00:00Z', now)).toBe('1:00pm tomorrow');
    expect(formatDeadline('2026-09-20T12:30:00Z', now)).toBe('12:30pm on 20 Sep');
    expect(formatDeadline(null, now)).toBeNull();
    expect(formatDeadline('junk', now)).toBeNull();
  });

  it('offers to apply credit when lessons are paused but nothing is left to pay', () => {
    const p = billingPrompt([item({ paused: true, outstandingMinor: 0 })], money)!;
    expect(p.amountMinor).toBe(0);
    expect(p.detail).toMatch(/credit/i);
    expect(p.detail).not.toMatch(/GH₵0\.00/);
  });

  it('names a month from its period, without drifting a month', () => {
    expect(monthName('2026-01')).toBe('January');
    expect(monthName('2026-12')).toBe('December');
    expect(monthName('2026-13')).toBeNull();
    expect(monthName('nope')).toBeNull();
  });
});

describe('billingPrompt: paying a month in two halves', () => {
  const now = new Date('2026-09-01T09:00:00Z');

  it('offers half alongside the whole when the server says the month can be split', () => {
    const p = billingPrompt([item({ outstandingMinor: 120000, halfMinor: 60000 })], money, now)!;
    expect(p.amountMinor).toBe(120000);
    expect(p.halfMinor).toBe(60000);
    expect(p.rest).toBeUndefined();
  });

  it('never offers half for an earlier month, against an older API, or when it equals the bill', () => {
    const earlier = billingPrompt(
      [item({ funded: true, dueMinor: 0, outstandingMinor: 0, halfMinor: 5000, earlierBalances: [{ period: '2026-08', amountMinor: 30000 }] })],
      money,
      now,
    )!;
    expect(earlier.urgency).toBe('earlier_balance');
    expect(earlier.halfMinor).toBeUndefined();
    expect(billingPrompt([item({ outstandingMinor: 120000 })], money, now)!.halfMinor).toBeUndefined();
    expect(billingPrompt([item({ outstandingMinor: 1, halfMinor: 1 })], money, now)!.halfMinor).toBeUndefined();
  });

  it('names the month it is asking for — near a month end that is the next one', () => {
    expect(billingPrompt([item({ period: '2026-12', outstandingMinor: 40000 })], money, now)!.title).toBe(
      'GH₵400.00 due for December',
    );
  });

  it('asks for the rest by its own date once part of the month is paid', () => {
    const p = billingPrompt(
      [
        item({
          outstandingMinor: 60000,
          halfMinor: null,
          paidInPart: true,
          dueOn: '2026-09-13',
          firstUncoveredAt: '2026-09-16T16:00:00Z',
        }),
      ],
      money,
      now,
    )!;
    expect(p.rest).toBe(true);
    expect(p.halfMinor).toBeUndefined();
    expect(p.title).toBe('GH₵600.00 left to pay for September');
    expect(p.detail).toBe("Pay by 13 Sep — Ama's lessons from 16 Sep go ahead once it's in.");
  });
});

describe('tutorBillingPrompt', () => {
  it('says nothing to the tutor about a month that is merely due, or even overdue', () => {
    // The tutor cannot pay this and has lost nothing yet. Surfacing it would tell
    // them their client is late on a bill they have no part in — friction bought
    // for no benefit, and a disclosure about the family that buys nothing either.
    expect(tutorBillingUrgency(item())).toBe('none');
    expect(tutorBillingUrgency(item({ overdue: true }))).toBe('none');
    expect(tutorBillingPrompt([item({ overdue: true })], money)).toBeNull();
    expect(tutorBillingPrompt([], money)).toBeNull();
    expect(tutorBillingPrompt(undefined, money)).toBeNull();
  });

  it('speaks up about lessons taught before they were paid for', () => {
    const p = tutorBillingPrompt(
      [item({ unfundedSessions: 1, unfundedMinor: 18000, counterpartName: 'Ama Mensah' })],
      money,
    );
    expect(p?.urgency).toBe('unpaid_work');
    expect(p?.title).toBe('1 lesson taught unpaid');
    // It must name what they are owed — that is the tutor's actual stake.
    expect(p?.detail).toContain('GH₵180.00');
    expect(p?.detail).toContain('Ama Mensah');
  });

  it('tells the tutor their next lesson is not paid for yet, before they would set off', () => {
    // Every lesson is paid for before it happens: an unpaid one near its start is
    // called off, so this is the tutor's business in a way a due month is not.
    const now = new Date('2026-09-14T09:00:00Z');
    const p = tutorBillingPrompt(
      [item({ nextLessonPaid: false, callOffAt: '2026-09-14T13:00:00Z', counterpartName: 'Ama Mensah' })],
      money,
      now,
    );
    expect(p?.urgency).toBe('next_unpaid');
    expect(p?.title).toContain('Ama Mensah');
    expect(p?.detail).toContain('1:00pm today');
    // Days away: nothing to say yet.
    expect(
      tutorBillingUrgency(item({ nextLessonPaid: false, callOffAt: '2026-09-20T13:00:00Z' }), now),
    ).toBe('none');
  });

  it('tells the tutor not to travel when lessons are off, and that taught work is still paid', () => {
    const p = tutorBillingPrompt([item({ paused: true, endsOn: '2026-10-03', counterpartName: 'Ama Mensah' })], money);
    expect(p?.urgency).toBe('paused');
    expect(p?.detail).toMatch(/don't travel/);
    expect(p?.detail).toContain('3 Oct');
    expect(p?.detail).toContain('already taught');
  });

  it('leads with the worst family and totals the rest', () => {
    const p = tutorBillingPrompt(
      [
        item({ contractId: 'a', unfundedSessions: 1, unfundedMinor: 18000 }),
        item({ contractId: 'b', paused: true, unfundedSessions: 4, unfundedMinor: 72000 }),
      ],
      money,
    );
    expect(p?.item.contractId).toBe('b');
    expect(p?.alsoAffected).toBe(1);
    expect(p?.totalUnpaidMinor).toBe(90000);
  });

  it('falls back to a neutral noun when the counterpart has no name', () => {
    const p = tutorBillingPrompt([item({ unfundedSessions: 1, unfundedMinor: 18000 })], money);
    expect(p?.detail).toContain('this family');
  });
});
