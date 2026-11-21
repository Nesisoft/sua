import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import {
  AuditLog,
  Contract,
  ContractAmendment,
  ContractSchedule,
  ContractSubject,
  PricingBand,
  Session,
  Subject,
  User,
} from '../database/entities';
import { SessionsModule } from '../sessions/sessions.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminContractsController } from './admin-contracts.controller';
import { AmendmentsController } from './amendments.controller';
import { AmendmentsService } from './amendments.service';
import { ContractStopController } from './contract-stop.controller';
import { ContractStopService } from './contract-stop.service';
import { ContractLifecycleService } from './contract-lifecycle.service';
import { MeetingLinkController } from './meeting-link.controller';
import { MeetingLinkService } from './meeting-link.service';
import { AdminMeetingPointController, MeetingPointController } from './meeting-point.controller';
import { MeetingPointService } from './meeting-point.service';

/**
 * Contracts module (Phase 7): the mutual contract-amendment flow. Applies
 * approved changes to `contract_subjects` + future sessions (regenerating via
 * SessionsModule.SessionSchedulingService); notifications via CommsModule.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AuditLog,
      ContractAmendment,
      Contract,
      ContractSubject,
      ContractSchedule,
      Session,
      Subject,
      PricingBand,
      User,
    ]),
    SessionsModule,
    WalletModule,
    CommsModule,
  ],
  controllers: [
    ContractStopController,
    MeetingLinkController,
    AmendmentsController,
    AdminContractsController,
    MeetingPointController,
    AdminMeetingPointController,
  ],
  providers: [AmendmentsService, ContractLifecycleService, ContractStopService, MeetingLinkService, MeetingPointService],
  exports: [ContractLifecycleService, MeetingPointService],
})
export class ContractsModule {}
