import { Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type { ContractStopDto } from '@sua/shared';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ContractStopService } from './contract-stop.service';

/** "Stop after this month" on a rolling arrangement — either party, no approval. */
@Controller('contracts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent', 'teacher')
export class ContractStopController {
  constructor(private readonly stops: ContractStopService) {}

  @Get(':id/stop')
  status(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ContractStopDto> {
    return this.stops.status(user.userId, id);
  }

  @Post(':id/stop')
  stop(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ContractStopDto> {
    return this.stops.stop(user.userId, id);
  }

  @Delete(':id/stop')
  undo(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<ContractStopDto> {
    return this.stops.undo(user.userId, id);
  }
}
