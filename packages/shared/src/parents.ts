/**
 * Parent profile & ward (student) contracts (Phase 2).
 * Wards are minors — only the schema-defined fields are ever captured, and the
 * parent must grant Act 843 child-data consent to create one.
 */
import type { WardDeviceStrategy } from './device-strategy';

export interface ParentProfileDto {
  userId: string;
  fullName: string | null;
  phoneE164: string | null;
  addressLine: string | null;
  city: string | null;
  region: string | null;
  /** Coarse ~5km geohash only — never precise home coordinates (privacy, §2.4). */
  addressGeohash5: string | null;
  addressVerifiedAt: string | null;
  /**
   * Available booking-fee credit (integer minor units). Accrued when the parent
   * cancels a paid booking (the fee is non-refundable but carries over) and
   * applied against the next booking fee it fully covers.
   */
  bookingFeeCreditMinor: number;
}

export interface WardDto {
  id: string;
  fullName: string;
  age: number | null;
  levelId: number | null;
  levelCode: string | null;
  classLabel: string | null;
  schoolName: string | null;
  /** Age-based virtual-session device default, derived from the level (Phase 7). */
  deviceStrategy: WardDeviceStrategy;
  createdAt: string;
}

export interface UpdateParentProfileRequest {
  fullName?: string;
  addressLine?: string;
  city?: string;
  region?: string;
  addressGeohash5?: string;
}

export interface CreateWardRequest {
  fullName: string;
  age?: number;
  levelId?: number;
  classLabel?: string;
  schoolName?: string;
  /** Act 843: parent affirms child-data consent on the ward's behalf. Required. */
  acceptChildDataConsent: boolean;
}

export interface UpdateWardRequest {
  fullName?: string;
  age?: number;
  levelId?: number;
  classLabel?: string;
  schoolName?: string;
}
