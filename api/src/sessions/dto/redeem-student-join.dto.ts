import { IsString, Length } from 'class-validator';
import type { RedeemStudentJoinRequest } from '@sua/shared';

export class RedeemStudentJoinDto implements RedeemStudentJoinRequest {
  @IsString()
  @Length(4, 64)
  code!: string;
}
