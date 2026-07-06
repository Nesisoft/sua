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
import { AmendmentsController } from './amendments.controller';
import { AmendmentsService } from './amendments.service';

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
    CommsModule,
  ],
  controllers: [AmendmentsController],
  providers: [AmendmentsService],
})
export class ContractsModule {}
