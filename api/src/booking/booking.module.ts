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
  ],
  controllers: [BookingController],
  providers: [BookingService],
  exports: [BookingService],
})
export class BookingModule {}
