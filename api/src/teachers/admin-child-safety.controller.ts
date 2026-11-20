import { Controller, Get, UseGuards } from '@nestjs/common';
import type { ChildSafetyRenewalReportDto } from '@sua/shared';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ChildSafetyRenewalService } from './child-safety-renewal.service';

/**
 * The ops list for a revised Child Safety policy (decision 6B): approved tutors
 * who have not re-signed, and whether the grace has run out for them. Lives in
 * the teachers module because the compliance module cannot import it (teachers
 * already imports compliance).
 */
@Controller('admin/compliance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminChildSafetyController {
  constructor(private readonly childSafety: ChildSafetyRenewalService) {}

  @Get('child-safety')
  report(): Promise<ChildSafetyRenewalReportDto> {
    return this.childSafety.report();
  }
}
