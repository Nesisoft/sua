import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import {
  AuditLog,
  Contract,
  ContractAmendment,
  ContractSchedule,
  ContractSubject,
  PricingBand,
  Session,
  Subject,
  User,
  Ward,
} from '../database/entities';
import { AppConfigService } from '../config/app-config.service';
import { googleMeetConfigIssue } from '../config/env.schema';
import { GoogleMeetProvider } from './meeting-rooms/google-meet.provider';
import { MEETING_ROOM_PROVIDER } from './meeting-rooms/meeting-room-provider';
import { MeetingRoomService } from './meeting-rooms/meeting-room.service';
import { SessionsModule } from '../sessions/sessions.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminContractsController } from './admin-contracts.controller';
import { AmendmentsController } from './amendments.controller';
import { AmendmentsService } from './amendments.service';
import { ContractStopController } from './contract-stop.controller';
import { ContractStopService } from './contract-stop.service';
import { ContractLifecycleService } from './contract-lifecycle.service';
import { MeetingLinkController } from './meeting-link.controller';
import { MeetingLinkService } from './meeting-link.service';
import { AdminMeetingPointController, MeetingPointController } from './meeting-point.controller';
import { MeetingPointService } from './meeting-point.service';

/**
 * Contracts module (Phase 7): the mutual contract-amendment flow. Applies
 * approved changes to `contract_subjects` + future sessions (regenerating via
 * SessionsModule.SessionSchedulingService); notifications via CommsModule.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AuditLog,
      ContractAmendment,
      Contract,
      ContractSubject,
      ContractSchedule,
      Session,
      Subject,
      PricingBand,
      User,
      Ward,
    ]),
    SessionsModule,
    WalletModule,
    CommsModule,
  ],
  controllers: [
    ContractStopController,
    MeetingLinkController,
    AmendmentsController,
    AdminContractsController,
    MeetingPointController,
    AdminMeetingPointController,
  ],
  providers: [
    AmendmentsService,
    ContractLifecycleService,
    ContractStopService,
    MeetingLinkService,
    MeetingPointService,
    MeetingRoomService,
    {
      // Sua's Google Meet rooms. The provider exists whenever the Google keys
      // are valid — not only under MEETING_ROOM_PROVIDER=google — so rooms
      // created while the setting was on can still be locked after it is
      // switched back. Without keys there is no provider and Sua manages no rooms.
      provide: MEETING_ROOM_PROVIDER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) =>
        googleMeetConfigIssue({ ...config.env, MEETING_ROOM_PROVIDER: 'google' }) === null
          ? new GoogleMeetProvider(config)
          : null,
    },
  ],
  exports: [ContractLifecycleService, MeetingPointService, MeetingRoomService],
})
export class ContractsModule {}
