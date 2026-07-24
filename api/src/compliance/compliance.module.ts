import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Consent,
  Contract,
  Dispute,
  LedgerAccount,
  ParentProfile,
  Payment,
  Payout,
  Review,
  Session,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  User,
  Ward,
} from '../database/entities';
import { ConsentService } from './consent.service';
import { CryptoService } from './crypto.service';
import { AdminComplianceController, DataRightsController } from './data-rights.controller';
import { DataRightsService } from './data-rights.service';
import { RetentionService } from './retention.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Consent,
      User,
      TeacherProfile,
      TeacherDocument,
      TeacherReference,
      ParentProfile,
      Ward,
      Contract,
      Session,
      Payment,
      Review,
      LedgerAccount,
      Payout,
      Dispute,
    ]),
  ],
  controllers: [DataRightsController, AdminComplianceController],
  providers: [ConsentService, CryptoService, DataRightsService, RetentionService],
  exports: [ConsentService, CryptoService, RetentionService],
})
export class ComplianceModule {}
