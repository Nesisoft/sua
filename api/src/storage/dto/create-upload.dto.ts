import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { IsUploadContentType } from '../../common/decorators/is-upload-content-type.decorator';

export class CreateUploadDto {
  /**
   * Required, and allowlisted — see `UPLOAD_CONTENT_TYPES` for why an
   * unvalidated value here was a stored-XSS vector against the admins who
   * review KYC documents.
   *
   * This validates what a client DECLARES. What makes the declaration binding
   * is `StorageService.getSignedUploadUrl`, which signs the type into the URL
   * (`signableHeaders`); without that the presigner drops it and any type could
   * be PUT to a URL minted for this one. The two halves are both needed.
   *
   * Deliberately NOT `@IsOptional`: omitting it would let the object be stored
   * with whatever default the store picks, which is the same unknown-type
   * problem one step removed.
   */
  @IsString()
  @MaxLength(127)
  @IsUploadContentType()
  contentType!: string;

  /**
   * The exact size of the file, in bytes. Required, and signed into the link as
   * `content-length` (see `getSignedUploadUrl`), so the store refuses a PUT of
   * any other size and nothing over `UPLOAD_MAX_BYTES` is ever signed. Optional
   * would let a client skip the limit by leaving it out.
   */
  @IsInt()
  @Min(1)
  sizeBytes!: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  filename?: string;
}
