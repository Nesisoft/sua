import {
  Body,
  Controller,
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
import { AmendmentsService } from './amendments.service';
import { AdminCancelContractDto } from './dto/admin-cancel-contract.dto';

/** Admin-only contract operations (Phase D): force-cancel a contract. */
@Controller('admin/contracts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminContractsController {
  constructor(private readonly amendments: AmendmentsService) {}

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminCancelContractDto,
  ) {
    return this.amendments.adminCancel(user.userId, id, dto);
  }
}
