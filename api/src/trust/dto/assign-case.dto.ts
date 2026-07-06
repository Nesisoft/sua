import { IsUUID } from 'class-validator';
import type { AssignCaseRequest } from '@sua/shared';

export class AssignCaseDto implements AssignCaseRequest {
  @IsUUID()
  assignedTo!: string;
}
