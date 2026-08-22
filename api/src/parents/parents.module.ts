import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ComplianceModule } from '../compliance/compliance.module';
import {
  Consent,
  ContractSubject,
  ContractWard,
  CurriculumLevel,
  ParentProfile,
  ProgressSummary,
  Session,
  User,
  Ward,
  WardDevice,
} from '../database/entities';
import { ParentsController } from './parents.controller';
import { ParentsService } from './parents.service';
import { ParentWardDeviceController, WardDevicePairController } from './ward-device.controller';
import { WardDeviceService } from './ward-device.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ParentProfile,
      Ward,
      User,
      CurriculumLevel,
      ContractWard,
      ContractSubject,
      WardDevice,
      Session,
      ProgressSummary,
      Consent,
    ]),
    ComplianceModule,
  ],
  controllers: [ParentsController, ParentWardDeviceController, WardDevicePairController],
  providers: [ParentsService, WardDeviceService],
  exports: [ParentsService, WardDeviceService],
})
export class ParentsModule {}
