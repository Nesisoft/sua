import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import {
  CalendarException,
  CheckinToken,
  Contract,
  ContractSchedule,
  ContractSubject,
  ContractSubjectTopic,
  CurriculumLevel,
  EscrowHold,
  Session,
  SessionEvent,
  SessionLog,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../database/entities';
import { ParentsModule } from '../parents/parents.module';
import { AdminHolidaysController } from './admin-holidays.controller';
import { AdminSessionsController } from './admin-sessions.controller';
import { HolidaysService } from './holidays.service';
import { SessionEventsService } from './session-events.service';
import { SessionLifecycleService } from './session-lifecycle.service';
import { SessionSchedulingService } from './session-scheduling.service';
import {
  SessionsController,
  StudentJoinPageController,
  WardSessionController,
} from './sessions.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Session,
      SessionEvent,
      CheckinToken,
      SessionLog,
      Contract,
      ContractSubject,
      ContractSubjectTopic,
      ContractSchedule,
      CalendarException,
      EscrowHold,
      Subject,
      CurriculumLevel,
      Ward,
      TeacherProfile,
      User,
    ]),
    CommsModule,
    ParentsModule, // WardDeviceService for ward-device scans
  ],
  controllers: [
    SessionsController,
    WardSessionController,
    StudentJoinPageController,
    AdminSessionsController,
    AdminHolidaysController,
  ],
  providers: [SessionEventsService, SessionSchedulingService, SessionLifecycleService, HolidaysService],
  exports: [SessionSchedulingService, SessionEventsService],
})
export class SessionsModule {}
