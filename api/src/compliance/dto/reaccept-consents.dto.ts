import { ArrayNotEmpty, IsArray, IsIn } from 'class-validator';
import { RECONSENT_POLICY_TYPES, type ReconsentPolicyType } from '@sua/shared';

export class ReacceptConsentsDto {
  /**
   * The documents being accepted. The service additionally requires that this
   * covers EVERY outstanding one — accepting revised Terms while declining the
   * revised Privacy Policy is not a state the product has.
   */
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(RECONSENT_POLICY_TYPES, { each: true })
  types!: ReconsentPolicyType[];
}
