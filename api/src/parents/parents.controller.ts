import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateWardDto } from './dto/create-ward.dto';
import { UpdateParentProfileDto } from './dto/update-parent-profile.dto';
import { UpdateWardDto } from './dto/update-ward.dto';
import { ParentsService } from './parents.service';

/** Parent self-service: profile + ward management. Authenticated parents only. */
@Controller('parents/me')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent')
export class ParentsController {
  constructor(private readonly parents: ParentsService) {}

  @Get()
  getProfile(@CurrentUser() user: AuthUser) {
    return this.parents.getProfileDto(user.userId);
  }

  @Put('profile')
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateParentProfileDto) {
    return this.parents.updateProfile(user.userId, dto);
  }

  @Get('wards')
  listWards(@CurrentUser() user: AuthUser) {
    return this.parents.listWards(user.userId);
  }

  @Post('wards')
  @HttpCode(HttpStatus.CREATED)
  createWard(@CurrentUser() user: AuthUser, @Body() dto: CreateWardDto, @Ip() ip: string) {
    return this.parents.createWard(user.userId, dto, ip);
  }

  @Put('wards/:id')
  updateWard(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWardDto,
  ) {
    return this.parents.updateWard(user.userId, id, dto);
  }

  @Delete('wards/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeWard(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.parents.removeWard(user.userId, id);
  }
}
