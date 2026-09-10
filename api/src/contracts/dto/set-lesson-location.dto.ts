import { IsLatitude, IsLongitude, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * The parent's pin for an in-person contract.
 *
 * `@IsLatitude`/`@IsLongitude` bound the values, but they accept 0,0 and a
 * swapped pair — both of which look like real places. The semantic check lives
 * in `isPlausibleCoordinate` (shared, unit-tested) and runs in the service, so
 * the client and the API apply exactly the same rule.
 */
export class SetLessonLocationDto {
  @IsLatitude()
  latitude!: number;

  @IsLongitude()
  longitude!: number;

  /** "Blue gate, opposite the Shell station" — the last few metres a map can't give. */
  @IsOptional()
  @IsString()
  @MaxLength(280)
  label?: string;
}
