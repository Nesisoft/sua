/**
 * Is a screen's state-driven content safe to render yet?
 *
 * A screen that picks WHAT to show from query data ("no children → add your
 * first child") must never treat MISSING data as EMPTY data. There is no
 * persisted query cache, so on a cold start `data` is `undefined` for every
 * query — and `(wards.data?.length ?? 0) === 0` therefore told established
 * families to "add your first child" for as long as the first fetch took, then
 * flipped to their real sessions. The empty state is a first-run message; being
 * shown it repeatedly reads as lost data.
 *
 * Pass the queries a branch actually reads:
 *   - `'error'`   — one failed with no cached data, so the branch cannot be
 *     decided at all. Say so; do not fall through to the empty state.
 *   - `'loading'` — one has never resolved. Render a placeholder.
 *   - `'ready'`   — every input is present. It may be stale and refetching in
 *     the background, which is fine: stale real data beats a wrong empty state.
 *
 * `'error'` wins over `'loading'`: queries retry once, so an error means the
 * fetch is finished and failed — waiting on a sibling query cannot rescue the
 * branch, and a skeleton that never resolves is worse than an honest message.
 */
export type LoadState = 'loading' | 'error' | 'ready';

/**
 * The slice of a TanStack `useQuery` result this needs. Structural, so it takes
 * a query result directly while keeping this module hook-free and unit-testable.
 */
export interface LoadStateInput {
  isPending: boolean;
  isError: boolean;
  data: unknown;
}

export function loadState(...queries: LoadStateInput[]): LoadState {
  // An error that still holds cached data is not a failure for the branch: the
  // background refetch failed, but what is on screen is real.
  if (queries.some((q) => q.isError && q.data === undefined)) return 'error';
  if (queries.some((q) => q.isPending)) return 'loading';
  return 'ready';
}
