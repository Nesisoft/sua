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
import { DisputesService } from './disputes.service';
import { AddEvidenceDto } from './dto/add-evidence.dto';
import { OpenDisputeDto } from './dto/open-dispute.dto';

/** Party-facing disputes (parent or teacher on their own contract's session). */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent', 'teacher')
export class DisputesController {
  constructor(private readonly disputes: DisputesService) {}

  @Post('sessions/:sessionId/dispute')
  @HttpCode(HttpStatus.CREATED)
  open(
    @CurrentUser() user: AuthUser,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() dto: OpenDisputeDto,
  ) {
    return this.disputes.open(user.userId, sessionId, dto);
  }

  @Get('disputes/mine')
  mine(@CurrentUser() user: AuthUser) {
    return this.disputes.listForUser(user.userId);
  }

  @Get('disputes/:id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.disputes.detailFor(user.userId, user.role, id);
  }

  @Post('disputes/:id/evidence')
  @HttpCode(HttpStatus.OK)
  addEvidence(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddEvidenceDto,
  ) {
    return this.disputes.addEvidence(user.userId, id, dto);
  }

  @Post('disputes/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  withdraw(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.disputes.withdraw(user.userId, id);
  }
}
