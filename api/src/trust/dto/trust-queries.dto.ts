import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { DISPUTE_STATUSES, SAFEGUARDING_STATUSES, type DisputeStatus } from '@sua/shared';

export class DisputeQueueQueryDto {
  @IsOptional()
  @IsIn(DISPUTE_STATUSES)
  status?: DisputeStatus;
}

export class SafeguardingQueueQueryDto {
  @IsOptional()
  @IsIn(SAFEGUARDING_STATUSES)
  status?: string;
}

export class ComplaintsQueryDto {
  @IsOptional()
  @IsUUID()
  teacherId?: string;
}
