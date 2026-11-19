/**
 * Admin catalog-management request contracts. The catalog (currencies, levels,
 * subjects, pricing bands, fee rules) is seeded by migrations and read publicly
 * via GET /catalog/*; these are the admin-only mutations under /admin/catalog/*.
 *
 * Delete semantics = **soft**: subjects/levels/currencies carry an `isActive`
 * flag; pricing bands and fee rules are effective-dated (close by setting
 * `effectiveTo`). Nothing is hard-deleted, so existing contracts/teachers that
 * reference a row stay intact.
 */

export interface CreateSubjectRequest {
  name: string;
  levelId: number;
}
export interface UpdateSubjectRequest {
  name?: string;
  levelId?: number;
  isActive?: boolean;
}

export interface CreateLevelRequest {
  /** Optional explicit id; the API assigns max(id)+1 when omitted. */
  id?: number;
  code: string;
  name: string;
  examContext?: string | null;
  sortOrder?: number;
}
export interface UpdateLevelRequest {
  code?: string;
  name?: string;
  examContext?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export interface CreatePricingBandRequest {
  levelId: number;
  currency?: string;
  minRateMinor: number;
  maxRateMinor: number;
  /** ISO date the band takes effect; defaults to today. */
  effectiveFrom?: string;
}
export interface UpdatePricingBandRequest {
  minRateMinor?: number;
  maxRateMinor?: number;
  effectiveFrom?: string;
  /** Set to close the band (soft-retire); null re-opens it. */
  effectiveTo?: string | null;
}

export interface CreateFeeRuleRequest {
  currency?: string;
  bookingFeeMinMinor: number;
  bookingFeeMaxMinor: number;
  bookingFeePctBps?: number;
  commissionBps?: number;
  ward2DiscountBps?: number;
  ward3plusDiscountBps?: number;
  noAccessFeeBps?: number;
  trialDays?: number;
  minContractMonths?: number;
  escrowAutoreleaseHours?: number;
  disputeWindowHours?: number;
  effectiveFrom?: string;
}
export type UpdateFeeRuleRequest = Partial<CreateFeeRuleRequest> & {
  /** Set to close this fee-rule version (soft-retire); null re-opens it. */
  effectiveTo?: string | null;
};

export interface CreateCurrencyRequest {
  code: string;
  name: string;
  symbol: string;
  minorUnit?: number;
}
export interface UpdateCurrencyRequest {
  name?: string;
  symbol?: string;
  minorUnit?: number;
  isActive?: boolean;
}

// --- pricing-band lookup (shared by the API validator and the client) ---

/** The fields of a pricing band needed to pick the active one for a level. */
export interface PricingBandLike {
  levelId: number;
  currency: string;
  minRateMinor: number;
  maxRateMinor: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

/** A row on an effective-dated catalog table (`pricing_bands`, `fee_rules`). */
export interface EffectiveDated {
  /** ISO `YYYY-MM-DD`. The row does NOT apply before this date. */
  effectiveFrom: string;
  /** ISO `YYYY-MM-DD`, or null for "still open". */
  effectiveTo: string | null;
}

export const ISO_TODAY = (): string => new Date().toISOString().slice(0, 10);

/**
 * The one row in force on `today`, or null.
 *
 * **Both halves of the window are checked.** Every reader in the codebase used to
 * test only `effectiveTo`, so a row dated to START next term passed the filter and
 * then sorted FIRST (newest `effectiveFrom` wins) — meaning an operator who
 * scheduled a future fee change, using the `effectiveFrom` field the admin API
 * accepts, applied it immediately. Effective dating that only ever looks at the
 * end date is not effective dating.
 *
 * Dates are compared as ISO `YYYY-MM-DD` strings, which sort lexicographically —
 * no Date parsing, so no UTC-midnight drift (the same reason `formatDueDate` and
 * `monthLabel` slice the parts by hand).
 */
export function activeOn<T extends EffectiveDated>(
  rows: readonly T[],
  today: string = ISO_TODAY(),
): T | null {
  return (
    rows
      .filter((r) => r.effectiveFrom <= today && (!r.effectiveTo || r.effectiveTo >= today))
      .slice()
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0] ?? null
  );
}

/**
 * The active pricing band for a level + currency. Mirrors the server-side lookup
 * in `TeachersService.validateRate`/`AmendmentsService.validateRate` — both of
 * which now call this — so the client can show the allowed hourly-rate range (and
 * pre-validate the teacher's input) before submitting.
 */
export function activePricingBand<T extends PricingBandLike>(
  bands: readonly T[],
  levelId: number,
  currency: string,
  today: string = ISO_TODAY(),
): T | null {
  return activeOn(
    bands.filter((b) => b.levelId === levelId && b.currency === currency),
    today,
  );
}

/** A `fee_rules` row, structurally — shared must not import the ORM entity. */
export interface FeeRuleLike extends EffectiveDated {
  currency: string;
}

/**
 * The fee rule in force for a currency on `today`. Four services selected this
 * independently with four copies of the same (half-correct) expression; they all
 * call this now, so the platform cannot apply one set of terms to a booking and a
 * different set to its settlement.
 */
export function activeFeeRule<T extends FeeRuleLike>(
  rules: readonly T[],
  currency: string,
  today: string = ISO_TODAY(),
): T | null {
  return activeOn(
    rules.filter((r) => r.currency === currency),
    today,
  );
}

// --- Public holidays ---------------------------------------------------------

/**
 * A public holiday Sua's ops team has entered. No lessons are generated on its
 * calendar day, and upcoming lessons already on the timetable for that day are
 * taken off when it is added (and put back if it is removed).
 *
 * `date` is a calendar day, `YYYY-MM-DD`, read in Ghana time (UTC+0).
 */
export interface HolidayDto {
  id: string;
  date: string;
  label: string;
}

export interface CreateHolidayRequest {
  date: string;
  label: string;
}

/** What adding a holiday on `date` would take off the timetable, for the confirm dialog. */
export interface HolidayImpactDto {
  date: string;
  lessons: number;
  arrangements: number;
}

export interface HolidayAddedDto {
  holiday: HolidayDto;
  lessonsRemoved: number;
  arrangements: number;
}

export interface HolidayRemovedDto {
  lessonsRestored: number;
  arrangements: number;
}
