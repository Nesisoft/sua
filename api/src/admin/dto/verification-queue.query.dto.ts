import { IsIn, IsOptional } from 'class-validator';
import { TEACHER_VERIF_STATUSES, type TeacherVerifStatus } from '@sua/shared';

export class VerificationQueueQueryDto {
  @IsOptional()
  @IsIn(TEACHER_VERIF_STATUSES)
  status?: TeacherVerifStatus;
}
