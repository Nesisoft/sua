import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Create a ward (minor). Parent must affirm Act 843 child-data consent. */
export class CreateWardDto {
  @IsString()
  @MaxLength(160)
  fullName!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  age?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(4)
  levelId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  classLabel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  schoolName?: string;

  // Enforced in the service so the rejection carries a clear safeguarding message.
  @IsBoolean()
  acceptChildDataConsent!: boolean;
}
