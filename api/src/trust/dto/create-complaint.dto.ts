import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import {
  CONDUCT_COMPLAINT_CATEGORIES,
  type ConductComplaintCategory,
  type CreateComplaintRequest,
} from '@sua/shared';

export class CreateComplaintDto implements CreateComplaintRequest {
  @IsUUID()
  teacherId!: string;

  @IsIn(CONDUCT_COMPLAINT_CATEGORIES)
  category!: ConductComplaintCategory;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  detail?: string;
}
