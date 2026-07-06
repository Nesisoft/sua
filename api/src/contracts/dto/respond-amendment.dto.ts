import { IsIn } from 'class-validator';
import type { RespondAmendmentRequest } from '@sua/shared';

export class RespondAmendmentDto implements RespondAmendmentRequest {
  @IsIn(['approve', 'reject'])
  decision!: 'approve' | 'reject';
}
