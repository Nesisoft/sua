import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookingModule } from '../booking/booking.module';
import {
  Booking,
  Contract,
  ContractSubject,
  Dispute,
  FeeRule,
  LedgerAccount,
  Payment,
  Payout,
  SafeguardingCase,
  Session,
  SessionEvent,
  TeacherBadge,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  User,
  VerificationReview,
  Ward,
} from '../database/entities';
import { ObservabilityModule } from '../observability/observability.module';
import { TeachersModule } from '../teachers/teachers.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminDashboardsController } from './admin-dashboards.controller';
import { AdminDirectoryController } from './admin-directory.controller';
import { AdminDirectoryService } from './admin-directory.service';
import { AdminKpiService } from './admin-kpi.service';
import { AdminTeacherPhotoController } from './admin-teacher-photo.controller';
import { AdminVerificationController } from './admin-verification.controller';
import { AdminVerificationService } from './admin-verification.service';
import { BookingMatchController } from './booking-match.controller';
import { CommsModule } from '../comms/comms.module';
import { BookingMatchService } from './booking-match.service';
import { ContractsModule } from '../contracts/contracts.module';

@Module({
  imports: [
    CommsModule,
    TypeOrmModule.forFeature([
      TeacherProfile,
      TeacherDocument,
      TeacherReference,
      TeacherSubject,
      TeacherBadge,
      VerificationReview,
      LedgerAccount,
      User,
      Booking,
      Contract,
      ContractSubject,
      Ward,
      Payment,
      FeeRule,
      Session,
      SessionEvent,
      Dispute,
      Payout,
      SafeguardingCase,
    ]),
    TeachersModule,
    BookingModule,
    WalletModule,
    ObservabilityModule,
    ContractsModule, // MeetingRoomService — a confirmed online match gets its room
  ],
  controllers: [
    AdminVerificationController,
    AdminTeacherPhotoController,
    BookingMatchController,
    AdminDashboardsController,
    AdminDirectoryController,
  ],
  providers: [AdminVerificationService, BookingMatchService, AdminKpiService, AdminDirectoryService],
})
export class AdminModule {}
