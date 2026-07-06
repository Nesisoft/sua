import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import {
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
} from '../database/entities';
import { SessionsModule } from '../sessions/sessions.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminDisputesController } from './admin-disputes.controller';
import { AdminSafeguardingController } from './admin-safeguarding.controller';
import { ComplaintsController } from './complaints.controller';
import { ComplaintsService } from './complaints.service';
import { DisputesController } from './disputes.controller';
import { DisputesService } from './disputes.service';
import { PublicReviewsController, ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';
import { SafeguardingService } from './safeguarding.service';

/**
 * Trust & operations (Phase 5): reviews, disputes + evidence, conduct
 * complaints, and safeguarding auto-pause. Dispute rulings post through the
 * Phase-4 ledger (WalletModule.SettlementService); session transitions reuse
 * SessionsModule.SessionEventsService; notifications are recorded via CommsModule.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Review,
      Dispute,
      DisputeEvidence,
      ConductComplaint,
      SafeguardingCase,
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
  ],
  controllers: [
    ReviewsController,
    PublicReviewsController,
    DisputesController,
    ComplaintsController,
    AdminDisputesController,
    AdminSafeguardingController,
  ],
  providers: [ReviewsService, DisputesService, ComplaintsService, SafeguardingService],
  exports: [SafeguardingService],
})
export class TrustModule {}
