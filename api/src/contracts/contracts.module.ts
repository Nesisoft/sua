import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import {
  Contract,
  ContractAmendment,
  ContractSchedule,
  ContractSubject,
  PricingBand,
  Session,
  Subject,
} from '../database/entities';
import { SessionsModule } from '../sessions/sessions.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminContractsController } from './admin-contracts.controller';
import { AmendmentsController } from './amendments.controller';
import { AmendmentsService } from './amendments.service';
import { ContractLifecycleService } from './contract-lifecycle.service';

/**
 * Contracts module (Phase 7): the mutual contract-amendment flow. Applies
 * approved changes to `contract_subjects` + future sessions (regenerating via
 * SessionsModule.SessionSchedulingService); notifications via CommsModule.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ContractAmendment,
      Contract,
      ContractSubject,
      ContractSchedule,
      Session,
      Subject,
      PricingBand,
    ]),
    SessionsModule,
    WalletModule,
    CommsModule,
  ],
  controllers: [AmendmentsController, AdminContractsController],
  providers: [AmendmentsService, ContractLifecycleService],
  exports: [ContractLifecycleService],
})
export class ContractsModule {}
