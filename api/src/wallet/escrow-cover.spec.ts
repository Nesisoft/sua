import type { EscrowHold } from '../database/entities';
import {
  canStretchTo,
  holdCovers,
  nextDay,
  orderHolds,
  owedByMonth,
  planReserve,
  reserveByHold,
  spareMinor,
} from './escrow-cover';

const hold = (p: Partial<EscrowHold> & { id: string }): EscrowHold =>
  ({
    amountMinor: 0,
    releasedMinor: 0,
    refundedMinor: 0,
    periodStart: null,
    periodEnd: null,
    ...p,
  }) as EscrowHold;

describe('escrow coverage', () => {
  it('orders holds by the soonest end, then the oldest start; open-ended last', () => {
    const ordered = orderHolds([
      hold({ id: 'open' }),
      hold({ id: 'mar', periodStart: '2026-03-01', periodEnd: '2026-04-01' }),
      // January's credit stretched to the end of March: same end as March's own.
      hold({ id: 'jan', periodStart: '2026-01-01', periodEnd: '2026-04-01' }),
      hold({ id: 'feb', periodStart: '2026-02-01', periodEnd: '2026-03-01' }),
    ]);
    expect(ordered.map((h) => h.id)).toEqual(['feb', 'jan', 'mar', 'open']);
  });

  it('pays a lesson from the hold that ends soonest, so later lessons are not starved', () => {
    // January's GH₵100, stretched to the end of March, and February's own
    // GH₵100. One GH₵100 lesson in each of February and March.
    const jan = hold({ id: 'jan', amountMinor: 10000, periodStart: '2026-01-01', periodEnd: '2026-04-01' });
    const feb = hold({ id: 'feb', amountMinor: 10000, periodStart: '2026-02-01', periodEnd: '2026-03-01' });
    const plan = planReserve([jan, feb], [
      { id: 'f', day: '2026-02-05', minor: 10000 },
      { id: 'm', day: '2026-03-05', minor: 10000 },
    ]);
    // Taking January's money for the February lesson (the oldest first) would
    // leave the March lesson with nothing: February's hold cannot reach March.
    expect(plan.unmet).toEqual([]);
    expect(plan.allocations.get('f')).toEqual([{ holdId: 'feb', minor: 10000, stretched: false }]);
    expect(plan.allocations.get('m')).toEqual([{ holdId: 'jan', minor: 10000, stretched: false }]);
  });

  it('gives an earlier lesson the first claim, and a later one what is left', () => {
    // October's hold, stretched over November when credit was carried, still
    // holds GH₵100 for an October lesson; November's own hold holds GH₵50.
    const oct = hold({ id: 'oct', amountMinor: 15000, periodStart: '2026-10-01', periodEnd: '2026-12-01' });
    const nov = hold({ id: 'nov', amountMinor: 5000, periodStart: '2026-11-01', periodEnd: '2026-12-01' });
    const plan = planReserve([nov, oct], [
      { id: 'later', day: '2026-11-20', minor: 10000 },
      { id: 'earlier', day: '2026-10-28', minor: 10000 },
    ]);
    expect(plan.allocations.get('earlier')).toEqual([{ holdId: 'oct', minor: 10000, stretched: false }]);
    expect(plan.allocations.get('later')).toEqual([
      { holdId: 'oct', minor: 5000, stretched: false },
      { holdId: 'nov', minor: 5000, stretched: false },
    ]);
  });

  it('breaks a same-day tie by the lesson, never by the order it was asked in', () => {
    const h = hold({ id: 'h', amountMinor: 10000, periodStart: '2026-10-01', periodEnd: '2026-11-01' });
    const x = { id: 'x', at: '2026-10-05T10:00:00.000Z', day: '2026-10-05', minor: 10000 };
    const y = { id: 'y', at: '2026-10-05T10:00:00.000Z', day: '2026-10-05', minor: 10000 };
    // Settling a lesson puts it LAST in the list. If that decided the tie, each
    // would hand the money to the other and neither would ever settle.
    for (const draws of [[x, y], [y, x]]) {
      const plan = planReserve([h], draws);
      expect(plan.allocations.get('x')).toEqual([{ holdId: 'h', minor: 10000, stretched: false }]);
      expect(plan.allocations.get('y')).toBeUndefined();
    }
    // An earlier start beats the id.
    const early = { ...y, at: '2026-10-05T08:00:00.000Z' };
    expect(planReserve([h], [x, early]).allocations.get('y')).toEqual([
      { holdId: 'h', minor: 10000, stretched: false },
    ]);
  });

  it('marks money found by stretching a finished period, which settlement cannot take yet', () => {
    const sep = hold({ id: 'sep', amountMinor: 10000, periodStart: '2026-09-01', periodEnd: '2026-10-01' });
    const plan = planReserve([sep], [{ id: 'l', day: '2026-10-05', minor: 10000 }]);
    expect(plan.allocations.get('l')).toEqual([{ holdId: 'sep', minor: 10000, stretched: true }]);
  });

  it('treats a hold as covering only inside its period and while it has money', () => {
    const h = hold({ id: 'h', amountMinor: 100, periodStart: '2026-02-01', periodEnd: '2026-03-01' });
    expect(holdCovers(h, '2026-02-15')).toBe(true);
    expect(holdCovers(h, '2026-01-31')).toBe(false);
    expect(holdCovers(h, '2026-03-01')).toBe(false); // end is exclusive
    expect(holdCovers({ ...h, releasedMinor: 100 }, '2026-02-15')).toBe(false);
  });

  it('spills a draw into the holds behind the first one that covers it', () => {
    // Carrying credit forward extends OLD over NEW's month, so both cover the
    // day and OLD is reached first — but it only holds GH₵20 of a GH₵200 lesson.
    const old = hold({ id: 'old', amountMinor: 2000, periodStart: '2026-01-01', periodEnd: '2026-03-01' });
    const now = hold({ id: 'new', amountMinor: 60000, periodStart: '2026-02-01', periodEnd: '2026-03-01' });
    const holds = [old, now];
    const draws = [
      { day: '2026-02-05', minor: 20000 },
      { day: '2026-02-06', minor: 20000 },
      { day: '2026-02-07', minor: 20000 },
    ];

    const reserved = reserveByHold(holds, draws);
    expect(reserved.get('old')).toBe(2000);
    expect(reserved.get('new')).toBe(58000);
    // GH₵620 funded against GH₵600 of work: exactly GH₵20 is spare, and it is
    // the later hold's — the earlier one is fully committed.
    expect(spareMinor(old, reserved)).toBe(0);
    expect(spareMinor(now, reserved)).toBe(2000);
  });

  it('stretches finished surplus onto delivered work the family never funded', () => {
    // A delivered lesson in an UNFUNDED month — the exposure cap permits it.
    // This USED to reserve nothing, on the grounds that escrow could never reach
    // the day anyway. That handed the family surplus owed for a lesson their
    // tutor had actually taught, and left the session unable to settle at all.
    // Decision 2026-09: surplus pays delivered work first. `carryForward` moves
    // the period so settlement can reach it; this is the matching reserve.
    const h = hold({ id: 'h', amountMinor: 25000, periodStart: '2026-01-01', periodEnd: '2026-02-01' });
    const reserved = reserveByHold([h], [{ day: '2026-03-10', minor: 20000 }]);
    expect(reserved.get('h')).toBe(20000);
    expect(spareMinor(h, reserved)).toBe(5000); // the true remainder is still the family's
  });

  it('never pulls a LATER period backwards onto an earlier lesson', () => {
    // March's money is still backing March's lessons. A February lesson the
    // family did not fund is not March's to pay for, or the tutor would be paid
    // out of money the family has not yet had the lessons for.
    const march = hold({ id: 'march', amountMinor: 60000, periodStart: '2026-03-01', periodEnd: '2026-04-01' });
    const reserved = reserveByHold([march], [{ day: '2026-02-14', minor: 20000 }]);
    expect(reserved.get('march')).toBeUndefined();
    expect(spareMinor(march, reserved)).toBe(60000);
  });

  it('spends a covering hold before stretching an older one', () => {
    const jan = hold({ id: 'jan', amountMinor: 30000, periodStart: '2026-01-01', periodEnd: '2026-02-01' });
    const feb = hold({ id: 'feb', amountMinor: 20000, periodStart: '2026-02-01', periodEnd: '2026-03-01' });
    const reserved = reserveByHold(
      [jan, feb],
      [
        { day: '2026-02-10', minor: 20000 }, // February: covered by feb
        { day: '2026-03-10', minor: 20000 }, // March:  unfunded, stretches back
      ],
    );
    expect(reserved.get('feb')).toBe(20000);
    // Only the March lesson reaches January, and it takes exactly its value.
    expect(reserved.get('jan')).toBe(20000);
    expect(spareMinor(jan, reserved)).toBe(10000);
    expect(spareMinor(feb, reserved)).toBe(0);
  });

  it('does not half-fund a lesson it cannot pay for', () => {
    // GH₵50 of surplus against a GH₵200 lesson. `allocateForSession` refuses to
    // pay a session out of escrow that is short of its value, so holding this
    // back would settle nobody: the tutor still could not be paid and the family
    // would no longer get the money either. Refunding it is the only outcome
    // that leaves someone with it.
    const h = hold({ id: 'h', amountMinor: 5000, periodStart: '2026-01-01', periodEnd: '2026-02-01' });
    const plan = planReserve([h], [{ day: '2026-03-10', minor: 20000 }]);
    expect(plan.reserved.get('h')).toBeUndefined();
    expect(plan.stretchedThrough).toBeNull();
    expect(spareMinor(h, plan.reserved)).toBe(5000);
  });

  it('reports the day a period has to be stretched through', () => {
    // What `coverDeliveredWork` moves the period to — taken from this same
    // function so the money held back and the period moved cannot disagree.
    const h = hold({ id: 'h', amountMinor: 60000, periodStart: '2026-01-01', periodEnd: '2026-02-01' });
    const plan = planReserve(
      [h],
      [
        { day: '2026-03-10', minor: 20000 },
        { day: '2026-03-24', minor: 20000 },
      ],
    );
    expect(plan.stretchedThrough).toBe('2026-03-24'); // the LATEST day needing cover
    expect(plan.reserved.get('h')).toBe(40000);
  });

  it('knows which holds can stretch forward', () => {
    const ended = hold({ id: 'e', periodStart: '2026-01-01', periodEnd: '2026-02-01' });
    expect(canStretchTo(ended, '2026-03-10')).toBe(true);
    expect(canStretchTo(ended, '2026-02-01')).toBe(true); // end is exclusive, so it is already past
    expect(canStretchTo(ended, '2026-01-15')).toBe(false); // inside its own period
    // An open-ended hold already covers every later day, so the covering pass
    // has it; calling it stretchable would double-count.
    expect(canStretchTo(hold({ id: 'open' }), '2026-03-10')).toBe(false);
  });

  it('steps to the next day across month, year and leap boundaries', () => {
    expect(nextDay('2026-03-10')).toBe('2026-03-11');
    expect(nextDay('2026-01-31')).toBe('2026-02-01');
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
    expect(nextDay('2028-02-28')).toBe('2028-02-29'); // 2028 is a leap year
  });

  it('never reserves past what a hold actually has left', () => {
    const h = hold({ id: 'h', amountMinor: 10000, releasedMinor: 4000, refundedMinor: 1000 });
    const reserved = reserveByHold([h], [{ day: '2026-02-05', minor: 9000 }]);
    expect(reserved.get('h')).toBe(5000);
    expect(spareMinor(h, reserved)).toBe(0);
  });

  it('is order-independent: the same draws reserve the same amounts', () => {
    const holds = [
      hold({ id: 'old', amountMinor: 3000, periodStart: '2026-01-01', periodEnd: '2026-03-01' }),
      hold({ id: 'new', amountMinor: 9000, periodStart: '2026-02-01', periodEnd: '2026-03-01' }),
    ];
    const draws = [
      { day: '2026-02-20', minor: 5000 },
      { day: '2026-02-10', minor: 5000 },
    ];
    const a = reserveByHold(holds, draws);
    const b = reserveByHold([...holds].reverse(), [...draws].reverse());
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
    expect(a.get('old')).toBe(3000);
    expect(a.get('new')).toBe(7000);
  });

  // --- what each month still owes (decision 2026-11, 1C) ---------------------

  it('reports the part of a lesson a short month cannot pay, on its day', () => {
    // October was paid GH₵150 but has two GH₵100 lessons to pay for.
    const oct = hold({ id: 'oct', amountMinor: 15000, periodStart: '2026-10-01', periodEnd: '2026-11-01' });
    const plan = planReserve([oct], [
      { day: '2026-10-05', minor: 10000 },
      { day: '2026-10-12', minor: 10000 },
    ]);
    expect(plan.unmet).toEqual([{ day: '2026-10-12', minor: 5000 }]);
  });

  it('reports nothing unmet when finished surplus can pay the lesson in full', () => {
    const sep = hold({ id: 'sep', amountMinor: 10000, periodStart: '2026-09-01', periodEnd: '2026-10-01' });
    const plan = planReserve([sep], [{ day: '2026-10-05', minor: 10000 }]);
    expect(plan.unmet).toEqual([]);
    expect(plan.stretchedThrough).toBe('2026-10-05');
  });

  it('groups what is owed by month and puts credit towards the OLDEST month first', () => {
    const sep = hold({ id: 'sep', amountMinor: 3000, periodStart: '2026-09-01', periodEnd: '2026-10-01' });
    const oct = hold({ id: 'oct', amountMinor: 15000, periodStart: '2026-10-01', periodEnd: '2026-11-01' });
    const plan = planReserve([sep, oct], [
      { day: '2026-10-05', minor: 10000 },
      { day: '2026-10-12', minor: 10000 },
      { day: '2026-11-03', minor: 10000 },
    ]);
    // October is short 5000 (and the GH₵30 from September cannot pay a whole
    // lesson, so it is NOT stretched); November has no money at all.
    const { months, creditLeftMinor } = owedByMonth(plan, [sep, oct], '2026-11-02');
    expect(months).toEqual([
      { period: '2026-10', unmetMinor: 5000, creditAppliedMinor: 3000, outstandingMinor: 2000 },
      { period: '2026-11', unmetMinor: 10000, creditAppliedMinor: 0, outstandingMinor: 10000 },
    ]);
    expect(creditLeftMinor).toBe(0);
  });

  it('counts only finished months as credit', () => {
    // October's spare is not credit until October is over: it is still backing
    // lessons that may yet happen this month.
    const oct = hold({ id: 'oct', amountMinor: 20000, periodStart: '2026-10-01', periodEnd: '2026-11-01' });
    const plan = planReserve([oct], [{ day: '2026-10-05', minor: 10000 }]);
    expect(owedByMonth(plan, [oct], '2026-10-20').creditLeftMinor).toBe(0);
    expect(owedByMonth(plan, [oct], '2026-11-01').creditLeftMinor).toBe(10000);
  });

  it('owes nothing when every lesson is covered', () => {
    const oct = hold({ id: 'oct', amountMinor: 20000, periodStart: '2026-10-01', periodEnd: '2026-11-01' });
    const plan = planReserve([oct], [{ day: '2026-10-05', minor: 20000 }]);
    expect(owedByMonth(plan, [oct], '2026-10-06').months).toEqual([]);
  });
});
