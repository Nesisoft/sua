import { IsString, MaxLength } from 'class-validator';

export class LogReferenceContactDto {
  @IsString()
  @MaxLength(1000)
  outcome!: string;
}
