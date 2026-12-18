import { ReviewAccountsModule } from '../identity/review/review-accounts.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import { ComplianceModule } from '../compliance/compliance.module';
import {
  AuditLog,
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
import { AdminChildSafetyController } from './admin-child-safety.controller';
import { DocumentFilesController } from './document-files.controller';
import { DocumentFilesService } from './document-files.service';
import { ChildSafetyRenewalService } from './child-safety-renewal.service';
import { TeacherPhotoService } from './teacher-photo.service';
import { TeachersService } from './teachers.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AuditLog,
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
    // Admins are paged when a photo arrives for review; the tutor is told the
    // outcome. Leaf module, no cycle.
    CommsModule,
    // Store-review demo tutors are kept out of real families' search. Leaf module.
    ReviewAccountsModule,
  ],
  // Self-service controller is registered first so GET /teachers/me resolves
  // before the public GET /teachers/:id wildcard.
  controllers: [
    TeacherSelfController,
    TeacherDiscoveryController,
    AdminChildSafetyController,
    DocumentFilesController,
  ],
  providers: [TeachersService, TeacherPhotoService, ChildSafetyRenewalService, DocumentFilesService],
  exports: [TeachersService, TeacherPhotoService, ChildSafetyRenewalService, DocumentFilesService],
})
export class TeachersModule {}
