import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { bigintTransformer } from './transformers';

/** Parent profile (Phase 2). Coarse geohash only — never precise home coords (§2.4). */
@Entity({ name: 'parent_profiles' })
export class ParentProfile {
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'address_line', type: 'text', nullable: true })
  addressLine!: string | null;

  @Column({ type: 'text', nullable: true })
  city!: string | null;

  @Column({ type: 'text', nullable: true })
  region!: string | null;

  @Column({ name: 'address_geohash5', type: 'text', nullable: true })
  addressGeohash5!: string | null;

  @Column({ name: 'address_verified_at', type: 'timestamptz', nullable: true })
  addressVerifiedAt!: Date | null;

  /**
   * Available booking-fee credit (integer minor units). Accrued when a parent
   * cancels a paid booking (fee is non-refundable → kept as revenue, credited
   * here) and consumed when a later booking fee is fully covered by it (§ 0007).
   */
  @Column({ name: 'booking_fee_credit_minor', type: 'bigint', default: 0, transformer: bigintTransformer })
  bookingFeeCreditMinor!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

/** A ward (student) belongs to a parent — NOT a user account. Minimal PII only. */
@Entity({ name: 'wards' })
export class Ward {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'parent_id', type: 'uuid' })
  parentId!: string;

  @Column({ name: 'full_name', type: 'text' })
  fullName!: string;

  @Column({ type: 'smallint', nullable: true })
  age!: number | null;

  @Column({ name: 'level_id', type: 'smallint', nullable: true })
  levelId!: number | null;

  @Column({ name: 'class_label', type: 'text', nullable: true })
  classLabel!: string | null;

  @Column({ name: 'school_name', type: 'text', nullable: true })
  schoolName!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
