import { ApiError } from '@sua/mobile-core';

/** Human-readable message from an API/network error. */
export function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Something went wrong';
}
