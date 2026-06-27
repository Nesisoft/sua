import { IsOptional, IsString, MaxLength } from 'class-validator';

export class RejectMatchDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
