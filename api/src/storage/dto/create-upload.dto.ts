import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateUploadDto {
  @IsOptional()
  @IsString()
  @MaxLength(127)
  contentType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  filename?: string;
}
