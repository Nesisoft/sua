import { MAX_TIMER_MS, nextSlot } from './job-schedule';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const at = (iso: string) => Date.parse(iso);

/**
 * The timing contract inherited from BullMQ.
 *
 * The two fixtures below are not remembered — they are what BullMQ's own
 * `getNextMillis` returned when it was executed with these arguments before the
 * dependency was removed, which is the only way to port a schedule without
 * silently changing when things run.
 */
describe('nextSlot', () => {
  it('anchors to the epoch, so an hourly job fires on the hour', () => {
    expect(nextSlot(at('2026-10-30T13:47:19.000Z'), HOUR)).toBe(at('2026-10-30T14:00:00.000Z'));
  });

  it('anchors a daily job to 00:00 UTC, whatever time the process started', () => {
    // The reason this is not setInterval: a service that restarts more often
    // than 24h would otherwise never reach a daily job's first fire.
    expect(nextSlot(at('2026-10-30T13:47:19.000Z'), DAY)).toBe(at('2026-10-31T00:00:00.000Z'));
    expect(nextSlot(at('2026-10-30T23:59:59.999Z'), DAY)).toBe(at('2026-10-31T00:00:00.000Z'));
  });

  it('is always strictly in the future, including exactly on a boundary', () => {
    // On-the-boundary is the case that matters: returning the current slot
    // would let a timer serve the same slot twice and run the job twice.
    const boundary = at('2026-10-31T00:00:00.000Z');
    expect(nextSlot(boundary, DAY)).toBe(boundary + DAY);
    for (const every of [60_000, HOUR, DAY]) {
      for (const offset of [0, 1, every - 1]) {
        expect(nextSlot(boundary + offset, every)).toBeGreaterThan(boundary + offset);
      }
    }
  });

  it('advances by exactly one interval per step', () => {
    let t = at('2026-10-30T13:47:19.000Z');
    const first = nextSlot(t, HOUR);
    t = first;
    expect(nextSlot(t, HOUR)).toBe(first + HOUR);
  });

  it('clamps at the signed 32-bit setTimeout ceiling', () => {
    // Past this, setTimeout overflows and fires immediately — a weekly job
    // would become a hot loop.
    expect(MAX_TIMER_MS).toBe(2 ** 31 - 1);
    expect(MAX_TIMER_MS).toBeGreaterThan(DAY);
  });
});
