import { registerDecorator, type ValidationOptions } from 'class-validator';
import { UPLOAD_CONTENT_TYPES, isUploadContentType } from '@sua/shared';

/**
 * A content type a presigned upload is allowed to declare.
 *
 * `@IsString() @MaxLength(127)` alone accepted anything, so a teacher could
 * declare `text/html` and have a reviewing admin's browser execute it from the
 * storage origin when they opened the document from the KYC review screen.
 *
 * This bounds the DECLARATION only. `StorageService.getSignedUploadUrl` is what
 * binds it to the object, by signing the type into the presigned PUT.
 *
 * Uses the shared `isUploadContentType` rather than `@IsIn` so the rule is the
 * one the clients can check against, and so matching is case-insensitive —
 * MIME types are case-insensitive per RFC 2045 §5.1, and a device reporting
 * `IMAGE/JPEG` is a legitimate upload, not an attack.
 */
export function IsUploadContentType(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isUploadContentType',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return isUploadContentType(typeof value === 'string' ? value : null);
        },
        defaultMessage(): string {
          return `must be one of: ${UPLOAD_CONTENT_TYPES.join(', ')}`;
        },
      },
    });
  };
}
