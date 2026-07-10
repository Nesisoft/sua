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
