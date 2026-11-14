import { Body, Controller, Get, HttpCode, HttpStatus, Ip, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { COLLECTED_CONSENT_TYPES, CONSENT_TYPES, type ConsentType } from '@sua/shared';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { BadRequestException } from '@nestjs/common';
import { DataRightsService } from './data-rights.service';
import { ReacceptConsentsDto } from './dto/reaccept-consents.dto';
import { ReconsentService } from './reconsent.service';

/** Self-service Act 843 rights: export my data + withdraw a consent. */
@Controller('me')
@UseGuards(JwtAuthGuard)
export class DataRightsController {
  constructor(
    private readonly dataRights: DataRightsService,
    private readonly reconsent: ReconsentService,
  ) {}

  /**
   * Whether this user still needs to accept a revised document. Both apps call
   * it once per launch and gate their tabs on it — the 2026-09-10 revision
   * changed what Sua does with location and phone numbers, so an old consent row
   * no longer describes reality.
   */
  @Get('consents/status')
  consentStatus(@CurrentUser() user: AuthUser) {
    return this.reconsent.status(user.userId);
  }

  /** Accept the revised documents. Every outstanding type must be named. */
  @Post('consents/reaccept')
  @HttpCode(HttpStatus.OK)
  reaccept(@CurrentUser() user: AuthUser, @Body() dto: ReacceptConsentsDto, @Ip() ip: string) {
    // Every other consent capture site records the caller IP; this one declared
    // the parameter and never passed it, so the acceptance of the REVISED
    // documents — the one most likely to be contested — had the weakest
    // evidentiary record of the four.
    return this.reconsent.reaccept(user.userId, dto, ip);
  }

  @Get('data-export')
  export(@CurrentUser() user: AuthUser) {
    return this.dataRights.exportForUser(user.userId);
  }

  @Post('consents/:type/withdraw')
  @HttpCode(HttpStatus.OK)
  withdraw(@CurrentUser() user: AuthUser, @Param('type') type: string) {
    if (!(CONSENT_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException('Unknown consent type');
    }
    if (!(COLLECTED_CONSENT_TYPES as readonly string[]).includes(type)) {
      // A permitted value Sua never asks for (today: marketing). Answering 200
      // {withdrawn: 0} read as "done" for something that was never given.
      throw new BadRequestException(`Sua doesn't ask for ${type} consent, so there is nothing to withdraw.`);
    }
    return this.dataRights.withdrawConsent(user.userId, type as ConsentType);
  }

  /** Pre-flight so the app can explain WHY deletion is blocked before confirming. */
  @Get('account/deletion-check')
  deletionCheck(@CurrentUser() user: AuthUser) {
    return this.dataRights.checkAccountDeletion(user.userId);
  }

  /**
   * Self-serve account deletion (Apple 5.1.1(v) / Play data-deletion).
   * Irreversible: anonymizes PII and deactivates the account, while preserving
   * the ledger/session/payment rows so the books still reconcile.
   */
  @Post('account/delete')
  @HttpCode(HttpStatus.OK)
  deleteAccount(@CurrentUser() user: AuthUser) {
    return this.dataRights.deleteOwnAccount(user.userId);
  }
}

/** Admin Act 843 operations: erase a data subject + consent-coverage report. */
@Controller('admin/compliance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminComplianceController {
  constructor(private readonly dataRights: DataRightsService) {}

  @Get('consent-coverage')
  coverage() {
    return this.dataRights.consentCoverage();
  }

  @Post('users/:id/erase')
  @HttpCode(HttpStatus.OK)
  erase(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.dataRights.eraseUser(id, user.userId);
  }
}
