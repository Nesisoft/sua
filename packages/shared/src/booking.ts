/**
 * Booking configurator & contract-scaffold contracts (Phase 2).
 *
 * A booking captures the parent's per-(ward, subject) configuration; because the
 * schema has no booking-line store, those lines are persisted as a `pending`
 * contract scaffold created alongside the booking. The admin later confirms the
 * match (commission + dates), flipping the booking to `contract_created`.
 */
import type { BookingStatus, ContractStatus, DeliveryMode } from './enums';

/** 52 weeks / 12 months — used to convert a contract's duration to billable weeks. */
export const WEEKS_PER_MONTH = 52 / 12;

/** Billable weeks for a whole-month contract duration (rounded to the nearest week). */
export function weeksForMonths(durationMonths: number): number {
  return Math.round(durationMonths * WEEKS_PER_MONTH);
}

/** Clamp an integer minor amount to [min, max]. */
export function clampMinor(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Estimated value of one booking line = rate × hours/session × sessions/week × weeks.
 * hours_per_session is NUMERIC(4,2), so exact integer math via centi-hours + BigInt
 * (never floats for money), rounded half-up to the nearest minor unit.
 */
export function estimateLineMinor(
  rateMinor: number,
  hoursPerSession: number,
  sessionsPerWeek: number,
  weeks: number,
): number {
  const centiHours = BigInt(Math.round(hoursPerSession * 100));
  const num =
    BigInt(rateMinor) * centiHours * BigInt(sessionsPerWeek) * BigInt(weeks);
  const denom = 100n;
  const q = num / denom;
  const r = num % denom;
  return Number(r * 2n >= denom ? q + 1n : q);
}

/** Multi-ward discount by 1-based ward index: 1st full price, 2nd 10%, 3rd+ 15%. */
export function wardDiscountBps(wardIndex: number, ward2Bps: number, ward3plusBps: number): number {
  if (wardIndex <= 1) return 0;
  if (wardIndex === 2) return ward2Bps;
  return ward3plusBps;
}

export interface ScheduleSlotRequest {
  weekday: number; // 0=Sun … 6=Sat
  startTime: string; // 'HH:MM'
  durationMinutes: number;
}

export interface BookingLineRequest {
  wardId: string;
  subjectId: string;
  mode: DeliveryMode;
  hoursPerSession: number;
  sessionsPerWeek: number;
  schedule?: ScheduleSlotRequest[];
}

export interface CreateBookingRequest {
  teacherId: string;
  durationMonths: number;
  currency?: string;
  lines: BookingLineRequest[];
}

export interface WardDiscountPreview {
  wardId: string;
  wardIndex: number;
  discountBps: number;
}

export interface BookingLineDto {
  wardId: string;
  subjectId: string;
  subjectName: string;
  mode: DeliveryMode;
  hourlyRateMinor: number;
  hoursPerSession: number;
  sessionsPerWeek: number;
}

export interface BookingDto {
  id: string;
  parentId: string;
  teacherId: string;
  status: BookingStatus;
  currency: string;
  durationMonths: number;
  estimatedTotalMinor: number;
  bookingFeeMinor: number;
  contractId: string | null;
  contractStatus: ContractStatus | null;
  createdAt: string;
}

export interface BookingDetailDto extends BookingDto {
  lines: BookingLineDto[];
  wardDiscounts: WardDiscountPreview[];
  /** Indicative monthly saving from multi-ward discounts (money applied at settlement, Phase 4). */
  projectedDiscountMinor: number;
}

export interface PayBookingResponse {
  paymentId: string;
  reference: string;
  /** Empty when the fee was settled internally from credit (no gateway checkout). */
  authorizationUrl: string;
  /**
   * True when the booking fee was covered entirely by the parent's accrued
   * credit and settled without a gateway charge — the client should skip
   * checkout and treat the booking as awaiting match.
   */
  settled?: boolean;
  /** Booking-fee credit applied to this charge (integer minor units). */
  creditAppliedMinor?: number;
}

/** Result of a parent cancelling a booking before it becomes a contract. */
export interface CancelBookingResponse {
  booking: BookingDetailDto;
  /**
   * Booking-fee credit accrued from this cancellation (integer minor units).
   * The fee is non-refundable but carries to the parent's next booking.
   */
  creditedMinor: number;
}

// --- admin match ---

export interface AdminBookingQueueItemDto {
  bookingId: string;
  parentName: string | null;
  teacherName: string | null;
  status: BookingStatus;
  estimatedTotalMinor: number;
  bookingFeeMinor: number;
  currency: string;
  createdAt: string;
}

export interface ConfirmMatchRequest {
  /** Optional override of the snapshotted commission; defaults to fee_rules.commission_bps. */
  commissionBps?: number;
  /** Optional ISO date the contract starts; defaults to today. */
  startDate?: string;
}
