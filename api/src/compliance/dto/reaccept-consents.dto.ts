import { ArrayNotEmpty, IsArray, IsIn } from 'class-validator';
import { POLICY_TYPES, type PolicyType } from '@sua/shared';

export class ReacceptConsentsDto {
  /**
   * The documents being accepted. The service additionally requires that this
   * covers EVERY outstanding one — accepting revised Terms while declining the
   * revised Privacy Policy is not a state the product has.
   */
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(POLICY_TYPES, { each: true })
  types!: PolicyType[];
}
