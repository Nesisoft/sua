import { IsIn, IsString, Matches, MaxLength } from 'class-validator';
import { DOCUMENT_TYPES, type DocumentType } from '@sua/shared';

/**
 * Register a KYC document the teacher already uploaded to object storage via
 * POST /storage/uploads. We store the returned object key (access-controlled),
 * never a public URL.
 */
export class AddTeacherDocumentDto {
  @IsIn(DOCUMENT_TYPES, { message: 'docType is not a recognised document type' })
  docType!: DocumentType;

  @IsString()
  @MaxLength(512)
  @Matches(/^uploads\//, { message: 'fileKey must be a key minted by POST /storage/uploads' })
  fileKey!: string;
}
