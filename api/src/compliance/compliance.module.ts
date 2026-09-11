import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Consent,
  Contract,
  Dispute,
  DisputeEvidence,
  LedgerAccount,
  ParentProfile,
  Payment,
  Payout,
  Review,
  Session,
  SessionEvent,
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
import { PoliciesModule } from '../policies/policies.module';
import { ReconsentService } from './reconsent.service';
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
      SessionEvent,
      Payment,
      Review,
      LedgerAccount,
      Payout,
      Dispute,
      DisputeEvidence,
    ]),
    // PoliciesModule supplies the published document titles the re-consent
    // screen shows. Leaf module (controllers + one cache), so no cycle.
    PoliciesModule,
  ],
  controllers: [DataRightsController, AdminComplianceController],
  providers: [ConsentService, CryptoService, DataRightsService, RetentionService, ReconsentService],
  exports: [ConsentService, CryptoService, RetentionService, ReconsentService],
})
export class ComplianceModule {}
