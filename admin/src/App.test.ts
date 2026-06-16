import { describe, expect, it } from 'vitest';
import { formatMinor } from '@sua/shared';

describe('admin consumes @sua/shared', () => {
  it('formats money in minor units', () => {
    expect(formatMinor(8000, 'GHS')).toBe('GH₵80.00');
  });
});
