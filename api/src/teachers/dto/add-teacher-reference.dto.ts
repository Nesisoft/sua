import { IsString, Matches, MaxLength } from 'class-validator';

export class AddTeacherReferenceDto {
  @IsString()
  @MaxLength(160)
  refName!: string;

  // Permissive phone format — referees may give a local (0XX...) or E.164 number.
  @Matches(/^[+0-9][0-9 ()-]{6,19}$/, { message: 'refPhone must be a valid phone number' })
  refPhone!: string;

  @IsString()
  @MaxLength(120)
  relationship!: string;
}
