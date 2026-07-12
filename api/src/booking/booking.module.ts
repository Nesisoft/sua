import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Booking,
  Contract,
  ContractSchedule,
  ContractSubject,
  ContractWard,
  FeeRule,
  Subject,
  TeacherAvailability,
  TeacherProfile,
  TeacherSubject,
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
      ContractSchedule,
      Ward,
      TeacherProfile,
      TeacherAvailability,
      TeacherSubject,
      Subject,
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
