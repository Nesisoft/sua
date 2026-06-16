import { IsString, MaxLength } from 'class-validator';

/**
 * Sign the Child Safety & Code of Conduct declaration. The submitted version must
 * match the platform's current policy version (enforced in the service) so a
 * teacher always signs the document they were actually shown.
 */
export class SignSafetyDeclarationDto {
  @IsString()
  @MaxLength(40)
  policyVersion!: string;
}
