import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ComplaintsService } from './complaints.service';
import { AssignCaseDto } from './dto/assign-case.dto';
import { ResolveSafeguardingDto } from './dto/resolve-safeguarding.dto';
import { ComplaintsQueryDto, SafeguardingQueueQueryDto } from './dto/trust-queries.dto';
import { SafeguardingService } from './safeguarding.service';

/** Admin safeguarding queue + case management, and the per-teacher complaint log. */
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminSafeguardingController {
  constructor(
    private readonly safeguarding: SafeguardingService,
    private readonly complaints: ComplaintsService,
  ) {}

  @Get('safeguarding-cases')
  list(@Query() query: SafeguardingQueueQueryDto) {
    return this.safeguarding.listQueue(query.status);
  }

  @Get('safeguarding-cases/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.safeguarding.getDetail(id);
  }

  @Post('safeguarding-cases/:id/assign')
  @HttpCode(HttpStatus.OK)
  assign(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignCaseDto,
  ) {
    return this.safeguarding.assign(user.userId, id, dto);
  }

  @Post('safeguarding-cases/:id/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveSafeguardingDto,
  ) {
    return this.safeguarding.resolve(user.userId, id, dto);
  }

  /** All conduct complaints, or one tutor's. Unfiltered is the ops default. */
  @Get('complaints')
  listComplaints(@Query() query: ComplaintsQueryDto) {
    return this.complaints.list(query.teacherId);
  }
}
