import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ComplianceModule } from '../compliance/compliance.module';
import {
  CurriculumLevel,
  PricingBand,
  SafetyDeclaration,
  Subject,
  TeacherAvailability,
  TeacherBadge,
  TeacherDocument,
  TeacherLevel,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  User,
  VerificationReview,
} from '../database/entities';
import {
  TeacherDiscoveryController,
  TeacherSelfController,
} from './teachers.controller';
import { TeachersService } from './teachers.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      TeacherProfile,
      TeacherSubject,
      TeacherLevel,
      TeacherAvailability,
      TeacherDocument,
      TeacherReference,
      SafetyDeclaration,
      TeacherBadge,
      VerificationReview,
      Subject,
      CurriculumLevel,
      PricingBand,
      User,
    ]),
    ComplianceModule,
  ],
  // Self-service controller is registered first so GET /teachers/me resolves
  // before the public GET /teachers/:id wildcard.
  controllers: [TeacherSelfController, TeacherDiscoveryController],
  providers: [TeachersService],
  exports: [TeachersService],
})
export class TeachersModule {}
