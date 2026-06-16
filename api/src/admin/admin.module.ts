import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  LedgerAccount,
  TeacherBadge,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  User,
  VerificationReview,
} from '../database/entities';
import { TeachersModule } from '../teachers/teachers.module';
import { AdminVerificationController } from './admin-verification.controller';
import { AdminVerificationService } from './admin-verification.service';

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
    ]),
    TeachersModule,
  ],
  controllers: [AdminVerificationController],
  providers: [AdminVerificationService],
})
export class AdminModule {}
