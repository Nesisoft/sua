import { registerDecorator, type ValidationOptions } from 'class-validator';
import { isGeohash } from '@sua/shared';

/**
 * A coarse geohash cell, validated against the geohash base32 alphabet.
 *
 * `@IsString() @MaxLength(12)` alone accepts anything — and a junk value is not
 * loud, it is silent: `geohashDistanceKm` returns null for an undecodable cell,
 * so a parent whose stored area is nonsense gets EVERY tutor filtered out of a
 * "tutors near me" search and no error to explain it. The alphabet lives in
 * `@sua/shared` beside the encoder, so this stays in step with what the clients
 * actually produce.
 *
 * An empty string is allowed: that is how the owner clears theirs.
 */
export function IsGeohashCell(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isGeohashCell',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string') return false;
          if (value.trim() === '') return true;
          return isGeohash(value);
        },
        defaultMessage(): string {
          return 'must be a valid area code (geohash)';
        },
      },
    });
  };
}
