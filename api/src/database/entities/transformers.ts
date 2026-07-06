import { ValueTransformer } from 'typeorm';

/**
 * Postgres BIGINT is returned by the driver as a string. We store money/counters
 * as integer minor units that are comfortably inside the JS safe-integer range,
 * so convert to `number` on read and back to string on write.
 */
export const bigintTransformer: ValueTransformer = {
  // Pass undefined through (so an unset column uses its DB DEFAULT); stringify numbers.
  to: (value?: number | null): string | null | undefined =>
    value === null || value === undefined ? value : String(value),
  from: (value?: string | null): number | null =>
    value === null || value === undefined ? null : Number(value),
};

/**
 * Postgres NUMERIC/DECIMAL is also returned as a string by the driver. Used for
 * small fixed-precision values (e.g. teacher rating_avg NUMERIC(3,2)) that are
 * safely representable as a JS number. `to` is identity (pg accepts a JS number
 * for NUMERIC, and an undefined value is omitted so the column DEFAULT applies);
 * `from` parses the string back to a number.
 */
export const numericTransformer: ValueTransformer = {
  to: (value?: number | null): number | null | undefined => value,
  from: (value?: string | null): number | null =>
    value === null || value === undefined ? null : Number(value),
};
