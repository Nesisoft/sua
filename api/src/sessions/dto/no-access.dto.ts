import { IsOptional, IsString, MaxLength } from 'class-validator';

export class NoAccessDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
