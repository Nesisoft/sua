import { IsString, MaxLength, MinLength } from 'class-validator';
import type { AddEvidenceRequest } from '@sua/shared';

export class AddEvidenceDto implements AddEvidenceRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  statement!: string;
}
