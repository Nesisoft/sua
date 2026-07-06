import { Body, Controller, HttpCode, HttpStatus, Put, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RegisterDeviceDto } from './dto/register-device.dto';
import { UsersService } from './users/users.service';

/** Register / refresh the caller's device push token (FCM) for notification fan-out. */
@Controller('me/devices')
@UseGuards(JwtAuthGuard)
export class DevicesController {
  constructor(private readonly users: UsersService) {}

  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  register(@CurrentUser() user: AuthUser, @Body() dto: RegisterDeviceDto): Promise<void> {
    return this.users.upsertDevice(user.userId, {
      platform: dto.platform,
      pushToken: dto.pushToken,
      label: dto.label,
    });
  }
}
