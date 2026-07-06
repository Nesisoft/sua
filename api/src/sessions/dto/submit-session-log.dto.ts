import { IsIn, IsInt, IsOptional, IsString, MaxLength } from 'class-validator';

export class SubmitSessionLogDto {
  @IsString()
  @MaxLength(2000)
  topicsCovered!: string;

  @IsInt()
  @IsIn([1, 2, 3], { message: 'engagement must be 1, 2 or 3' })
  engagement!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  homework?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  parentNotes?: string;
}
