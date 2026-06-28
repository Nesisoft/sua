import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateWardDeviceDto } from './dto/create-ward-device.dto';
import { PairWardDeviceDto } from './dto/pair-ward-device.dto';
import { WardDeviceService } from './ward-device.service';

/** Parent issues/lists/revokes a ward's paired scanner devices. */
@Controller('parents/me/wards/:wardId/devices')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent')
export class ParentWardDeviceController {
  constructor(private readonly devices: WardDeviceService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @CurrentUser() user: AuthUser,
    @Param('wardId', ParseUUIDPipe) wardId: string,
    @Body() dto: CreateWardDeviceDto,
  ) {
    return this.devices.create(user.userId, wardId, dto);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Param('wardId', ParseUUIDPipe) wardId: string) {
    return this.devices.list(user.userId, wardId);
  }

  @Post(':deviceId/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(
    @CurrentUser() user: AuthUser,
    @Param('wardId', ParseUUIDPipe) wardId: string,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
  ) {
    return this.devices.revoke(user.userId, wardId, deviceId);
  }
}

/** Public: a ward device redeems its pairing code for a standing secret. */
@Controller('ward-devices')
export class WardDevicePairController {
  constructor(private readonly devices: WardDeviceService) {}

  @Post('pair')
  @HttpCode(HttpStatus.OK)
  pair(@Body() dto: PairWardDeviceDto) {
    return this.devices.pair(dto);
  }
}
