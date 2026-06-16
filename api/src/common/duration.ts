/** Parse a short duration string like '15m', '30d', '3600' into seconds. */
export function parseDurationToSeconds(input: string): number {
  const match = /^(\d+)\s*([smhd])$/.exec(input.trim());
  if (!match) {
    const asNumber = Number(input);
    if (Number.isFinite(asNumber)) {
      return Math.floor(asNumber);
    }
    throw new Error(`Invalid duration: ${input}`);
  }
  const value = parseInt(match[1], 10);
  const unitSeconds: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
  return value * unitSeconds[match[2]];
}
