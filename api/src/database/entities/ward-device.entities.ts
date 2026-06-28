import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Ward devices: parent-authorised "secondary scanners" for JHS/SHS students —
 * delegated scan-only access, not a full account (§2.6). The pairing/device
 * secret is stored hashed in pairing_token.
 */
@Entity({ name: 'ward_devices' })
export class WardDevice {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'ward_id', type: 'uuid' })
  wardId!: string;

  @Column({ name: 'authorised_by', type: 'uuid' })
  authorisedBy!: string;

  @Column({ name: 'device_label', type: 'text', nullable: true })
  deviceLabel!: string | null;

  /** Hash of the pairing code, then of the standing device secret (never stored in clear). */
  @Column({ name: 'pairing_token', type: 'text' })
  pairingToken!: string;

  @Column({ name: 'push_token', type: 'text', nullable: true })
  pushToken!: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'authorised_at', type: 'timestamptz', default: () => 'now()' })
  authorisedAt!: Date;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;
}
