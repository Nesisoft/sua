import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Contract,
  Conversation,
  Message,
  Notification,
  ProgressSummary,
  Session,
  SessionLog,
  TeacherProfile,
  User,
  UserDevice,
  Ward,
} from '../database/entities';
import { MessagingController, AdminConversationsController } from './messaging.controller';
import { MessagingService } from './messaging.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { ProgressController } from './progress.controller';
import { ProgressSummaryService } from './progress-summary.service';
import { ApnsPushSender } from './push/apns-push-sender';
import { FcmPushSender, LogPushSender, pushSenderProvider, PUSH_SENDER } from './push/push-sender';
import { ArkeselSmsSender, HubtelSmsSender, LogSmsSender, smsSenderProvider, SMS_SENDER } from './sms/sms-sender';
import { SmsRateLimiter } from './sms/sms-rate-limiter';
import { UssdController } from './ussd/ussd.controller';
import { UssdService } from './ussd/ussd.service';

/**
 * Communication & notifications (Phase 6): in-app masked messaging, FCM push +
 * Hubtel SMS fan-out of the queued `notifications` rows, USSD (tier-3), and
 * monthly progress summaries. Senders sit behind interfaces (log-only default),
 * mirroring OtpSender/PayoutProvider. AuditService + RedisService are global.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Notification,
      UserDevice,
      TeacherProfile,
      User,
      Conversation,
      Message,
      ProgressSummary,
      Contract,
      Session,
      SessionLog,
      Ward,
    ]),
  ],
  controllers: [
    MessagingController,
    AdminConversationsController,
    NotificationsController,
    ProgressController,
    UssdController,
  ],
  providers: [
    NotificationsService,
    MessagingService,
    ProgressSummaryService,
    UssdService,
    LogSmsSender,
    HubtelSmsSender,
    ArkeselSmsSender,
    SmsRateLimiter,
    smsSenderProvider,
    LogPushSender,
    FcmPushSender,
    ApnsPushSender,
    pushSenderProvider,
  ],
  exports: [
    NotificationsService,
    MessagingService,
    ProgressSummaryService,
    SMS_SENDER,
    PUSH_SENDER,
    // IdentityModule's OTP sender spends the reserved SMS budget.
    SmsRateLimiter,
  ],
})
export class CommsModule {}
