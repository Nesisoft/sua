import { ReviewAccountsModule } from '../identity/review/review-accounts.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Booking,
  Contract,
  ContractSchedule,
  ContractSubject,
  ContractSubjectTopic,
  ContractWard,
  CurriculumLevel,
  FeeRule,
  Subject,
  TeacherAvailability,
  TeacherLevel,
  TeacherProfile,
  User,
  Ward,
} from '../database/entities';
import { TeachersModule } from '../teachers/teachers.module';
import { PaymentsModule } from '../payments/payments.module';
import { BookingController } from './booking.controller';
import { BookingService } from './booking.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Booking,
      Contract,
      ContractWard,
      ContractSubject,
      ContractSubjectTopic,
      ContractSchedule,
      Ward,
      TeacherProfile,
      TeacherAvailability,
      TeacherLevel,
      Subject,
      CurriculumLevel,
      FeeRule,
      User,
    ]),
    PaymentsModule,
    // The Child Safety re-sign check (decision 6B). No cycle: teachers imports
    // only compliance and comms.
    TeachersModule,
    // Store-review demo accounts book only each other. Leaf module.
    ReviewAccountsModule,
  ],
  controllers: [BookingController],
  providers: [BookingService],
  exports: [BookingService],
})
export class BookingModule {}
