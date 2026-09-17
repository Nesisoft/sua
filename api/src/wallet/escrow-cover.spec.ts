import type { EscrowHold } from '../database/entities';
import { holdCovers, orderHolds, reserveByHold, spareMinor } from './escrow-cover';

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
  it('orders holds oldest period first, nulls ahead of dated ones', () => {
    const ordered = orderHolds([
      hold({ id: 'b', periodStart: '2026-03-01' }),
      hold({ id: 'a', periodStart: '2026-01-01' }),
      hold({ id: 'open' }),
    ]);
    expect(ordered.map((h) => h.id)).toEqual(['open', 'a', 'b']);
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

  it('reserves nothing for a draw no hold covers', () => {
    // A delivered lesson in an UNFUNDED month: the exposure cap permits it, and
    // escrow can never pay it. Reserving the family's older surplus against it
    // would strand that money — neither side could ever have it.
    const h = hold({ id: 'h', amountMinor: 5000, periodStart: '2026-01-01', periodEnd: '2026-02-01' });
    const reserved = reserveByHold([h], [{ day: '2026-03-10', minor: 20000 }]);
    expect(reserved.get('h')).toBeUndefined();
    expect(spareMinor(h, reserved)).toBe(5000);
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
});
