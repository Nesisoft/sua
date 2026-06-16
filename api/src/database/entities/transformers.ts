import { ValueTransformer } from 'typeorm';

/**
 * Postgres BIGINT is returned by the driver as a string. We store money/counters
 * as integer minor units that are comfortably inside the JS safe-integer range,
 * so convert to `number` on read and back to string on write.
 */
export const bigintTransformer: ValueTransformer = {
  to: (value?: number | null): string | null =>
    value === null || value === undefined ? null : String(value),
  from: (value?: string | null): number | null =>
    value === null || value === undefined ? null : Number(value),
};
