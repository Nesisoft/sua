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
import { BookingMatchService } from './booking-match.service';
import { BookingQueueQueryDto } from './dto/booking-queue.query.dto';
import { ConfirmMatchDto } from './dto/confirm-match.dto';
import { RejectMatchDto } from './dto/reject-match.dto';

/** Admin match confirmation: turn a paid booking into a pending contract. */
@Controller('admin/bookings')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class BookingMatchController {
  constructor(private readonly match: BookingMatchService) {}

  @Get()
  list(@Query() query: BookingQueueQueryDto) {
    return this.match.listQueue(query.status);
  }

  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.match.getDetail(id);
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmMatchDto,
  ) {
    return this.match.confirm(user.userId, id, dto);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectMatchDto,
  ) {
    return this.match.reject(user.userId, id, dto.reason);
  }
}
