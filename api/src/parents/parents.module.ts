import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ComplianceModule } from '../compliance/compliance.module';
import {
  ContractSubject,
  ContractWard,
  CurriculumLevel,
  ParentProfile,
  User,
  Ward,
} from '../database/entities';
import { ParentsController } from './parents.controller';
import { ParentsService } from './parents.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ParentProfile,
      Ward,
      User,
      CurriculumLevel,
      ContractWard,
      ContractSubject,
    ]),
    ComplianceModule,
  ],
  controllers: [ParentsController],
  providers: [ParentsService],
  exports: [ParentsService],
})
export class ParentsModule {}
