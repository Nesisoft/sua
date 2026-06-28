import { IsOptional, IsString, MaxLength } from 'class-validator';

export class VirtualOpenDto {
  @IsOptional()
  @IsString()
  @MaxLength(512)
  externalLink?: string;
}
