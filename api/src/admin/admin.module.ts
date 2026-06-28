import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookingModule } from '../booking/booking.module';
import {
  Booking,
  Contract,
  FeeRule,
  LedgerAccount,
  Payment,
  TeacherBadge,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  User,
  VerificationReview,
} from '../database/entities';
import { TeachersModule } from '../teachers/teachers.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminVerificationController } from './admin-verification.controller';
import { AdminVerificationService } from './admin-verification.service';
import { BookingMatchController } from './booking-match.controller';
import { BookingMatchService } from './booking-match.service';

@Module({
  imports: [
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
      Payment,
      FeeRule,
    ]),
    TeachersModule,
    BookingModule,
    WalletModule,
  ],
  controllers: [AdminVerificationController, BookingMatchController],
  providers: [AdminVerificationService, BookingMatchService],
})
export class AdminModule {}
