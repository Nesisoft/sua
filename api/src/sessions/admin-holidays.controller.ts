import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { HolidayAddedDto, HolidayDto, HolidayImpactDto, HolidayRemovedDto } from '@sua/shared';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateHolidayDto } from './dto/create-holiday.dto';
import { HolidaysService } from './holidays.service';

/** Public holidays — days with no lessons. Entered by ops, never pre-loaded. */
@Controller('admin/holidays')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminHolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  list(): Promise<HolidayDto[]> {
    return this.holidays.list();
  }

  /** How many upcoming lessons a date would take off the timetable — for the confirm dialog. */
  @Get('impact')
  impact(@Query('date') date: string): Promise<HolidayImpactDto> {
    return this.holidays.impact(date);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  add(@CurrentUser() user: AuthUser, @Body() dto: CreateHolidayDto): Promise<HolidayAddedDto> {
    return this.holidays.add(user.userId, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<HolidayRemovedDto> {
    return this.holidays.remove(user.userId, id);
  }
}
