import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import {
  AuditLog,
  ConductComplaint,
  Contract,
  Dispute,
  DisputeEvidence,
  Review,
  SafeguardingCase,
  Session,
  SessionEvent,
  SessionLog,
  TeacherProfile,
  User,
  Ward,
  WelfareReport,
} from '../database/entities';
import { SessionsModule } from '../sessions/sessions.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminDisputesController } from './admin-disputes.controller';
import { AdminSafeguardingController } from './admin-safeguarding.controller';
import { ComplaintsController } from './complaints.controller';
import {
  AdminWelfareReportsController,
  WelfareReportsController,
} from './welfare-reports.controller';
import { WelfareReportsService } from './welfare-reports.service';
import { ComplianceModule } from '../compliance/compliance.module';
import { ComplaintsService } from './complaints.service';
import { DisputesController } from './disputes.controller';
import { DisputesService } from './disputes.service';
import { PublicReviewsController, ReviewsController } from './reviews.controller';
import { AdminReviewsController, ReviewReportsController } from './review-moderation.controller';
import { ReviewModerationService } from './review-moderation.service';
import { ReviewsService } from './reviews.service';
import { SafeguardingService } from './safeguarding.service';
import { ContractsModule } from '../contracts/contracts.module';

/**
 * Trust & operations (Phase 5): reviews, disputes + evidence, conduct
 * complaints, and safeguarding auto-pause. Dispute rulings post through the
 * Phase-4 ledger (WalletModule.SettlementService); session transitions reuse
 * SessionsModule.SessionEventsService; notifications are recorded via CommsModule.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AuditLog, // read-only: review reports and decisions are audit rows
      Review,
      Dispute,
      DisputeEvidence,
      ConductComplaint,
      SafeguardingCase,
      WelfareReport,
      Ward,
      Session,
      SessionEvent,
      SessionLog,
      Contract,
      TeacherProfile,
      User,
    ]),
    WalletModule,
    SessionsModule,
    CommsModule,
    ComplianceModule, // CryptoService — the welfare narrative is encrypted at rest
    ContractsModule, // MeetingRoomService — a freeze closes the lesson room at once
  ],
  controllers: [
    ReviewsController,
    PublicReviewsController,
    ReviewReportsController,
    AdminReviewsController,
    DisputesController,
    ComplaintsController,
    WelfareReportsController,
    AdminWelfareReportsController,
    AdminDisputesController,
    AdminSafeguardingController,
  ],
  providers: [
    ReviewsService,
    ReviewModerationService,
    DisputesService,
    ComplaintsService,
    SafeguardingService,
    WelfareReportsService,
  ],
  exports: [SafeguardingService],
})
export class TrustModule {}
