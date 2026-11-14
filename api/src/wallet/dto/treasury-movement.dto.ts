import { IsIn, IsInt, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import {
  TREASURY_MOVEMENT_DIRECTIONS,
  type RecordTreasuryMovementRequest,
  type TreasuryMovementDirection,
} from '@sua/shared';

/**
 * Money Sua itself moved in or out of the gateway balance. Every field is
 * required: a move nobody can trace back to the gateway's dashboard, or explain,
 * is exactly the unexplained difference this exists to remove.
 */
export class RecordTreasuryMovementDto implements RecordTreasuryMovementRequest {
  /** Minted once per intended move, so a retry or a double-click records it once. */
  @IsUUID()
  requestId!: string;

  @IsIn(TREASURY_MOVEMENT_DIRECTIONS as unknown as string[])
  direction!: TreasuryMovementDirection;

  /** Pesewas. Capped at GH₵100,000,000 — far above any real move, well inside a safe integer. */
  @IsInt()
  @Min(1)
  @Max(10_000_000_000)
  amountMinor!: number;

  @IsString()
  @MinLength(3)
  @MaxLength(120)
  externalRef!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(500)
  note!: string;
}
