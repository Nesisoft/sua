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
import { AmendmentsService } from './amendments.service';
import { ProposeAmendmentDto } from './dto/propose-amendment.dto';
import { RespondAmendmentDto } from './dto/respond-amendment.dto';

/** Mutual contract amendments — either party of a contract may propose/respond. */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent', 'teacher')
export class AmendmentsController {
  constructor(private readonly amendments: AmendmentsService) {}

  @Post('contracts/:contractId/amendments')
  @HttpCode(HttpStatus.CREATED)
  propose(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
    @Body() dto: ProposeAmendmentDto,
  ) {
    return this.amendments.propose(user.userId, contractId, dto);
  }

  @Get('contracts/:contractId/amendments')
  list(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
  ) {
    return this.amendments.listForContract(user.userId, contractId);
  }

  @Get('amendments/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.amendments.get(user.userId, id);
  }

  @Post('amendments/:id/respond')
  @HttpCode(HttpStatus.OK)
  respond(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RespondAmendmentDto,
  ) {
    return this.amendments.respond(user.userId, id, dto);
  }

  @Post('amendments/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  withdraw(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.amendments.withdraw(user.userId, id);
  }
}
