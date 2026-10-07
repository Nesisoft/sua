import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Submit a profile photo for review.
 *
 * Takes an object KEY, never a URL. The field this replaces was
 * `UpdateTeacherProfileDto.photoUrl`, validated as `@IsString()
 * @MaxLength(1024)` — any string — written straight through and emitted raw by
 * `buildPublicTeacherDto` on the UNAUTHENTICATED `GET /teachers`. Rendering
 * that in a client would have let a tutor aim every searching parent's browser
 * at a host of their choosing: an undisclosed processor under Act 843, and
 * arbitrary imagery in front of families. A key cannot name a host, and
 * `TeacherPhotoService.ownsKey` additionally pins it to this tutor's own
 * upload namespace.
 */
export class SetTeacherPhotoDto {
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  key!: string;

  /** Validated against PROFILE_PHOTO_CONTENT_TYPES in the service (raster only, no SVG). */
  @IsString()
  @MaxLength(127)
  contentType!: string;
}

/** Declining a photo requires saying why — the tutor reads this note verbatim. */
export class RejectTeacherPhotoDto {
  @IsString()
  @MinLength(5, { message: 'Say why the photo cannot be used — the tutor sees this note.' })
  @MaxLength(500)
  note!: string;
}
