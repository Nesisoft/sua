import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateWelfareReportDto } from './dto/create-welfare-report.dto';
import { ResolveWelfareReportDto } from './dto/resolve-welfare-report.dto';
import { WelfareReportsService } from './welfare-reports.service';

/**
 * Raise a welfare concern about a CHILD or HOUSEHOLD. This is the path the
 * child-safety declaration every tutor signs actually promises.
 */
@Controller('welfare-reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('teacher', 'parent', 'admin', 'super_admin')
export class WelfareReportsController {
  constructor(private readonly reports: WelfareReportsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateWelfareReportDto) {
    return this.reports.create(user.userId, dto);
  }

  /** The reporter's own history — confirmation that a concern was received. */
  @Get('me')
  listMine(@CurrentUser() user: AuthUser) {
    return this.reports.listMine(user.userId);
  }
}

@Controller('admin/welfare-reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminWelfareReportsController {
  constructor(private readonly reports: WelfareReportsService) {}

  @Get()
  list(@Query('status') status?: string) {
    return this.reports.list(status as never);
  }

  /** Decrypts the narrative — the only place it is exposed. */
  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.reports.getDetail(id, user.userId);
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ResolveWelfareReportDto,
  ) {
    return this.reports.resolve(user.userId, id, dto);
  }
}
