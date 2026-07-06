import { parseDurationToSeconds } from './duration';

describe('parseDurationToSeconds', () => {
  it('parses unit suffixes', () => {
    expect(parseDurationToSeconds('45s')).toBe(45);
    expect(parseDurationToSeconds('15m')).toBe(900);
    expect(parseDurationToSeconds('2h')).toBe(7200);
    expect(parseDurationToSeconds('30d')).toBe(2_592_000);
  });

  it('parses a bare number as seconds', () => {
    expect(parseDurationToSeconds('3600')).toBe(3600);
  });

  it('throws on garbage', () => {
    expect(() => parseDurationToSeconds('soon')).toThrow();
  });
});
