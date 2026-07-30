import { Injectable, Logger, Provider } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { SMS_SENDER, type SmsSender } from '../../comms/sms/sms-sender';

export interface OtpSender {
  send(phoneE164: string, code: string): Promise<void>;
}

export const OTP_SENDER = Symbol('OTP_SENDER');

function maskPhone(phone: string): string {
  return phone.length <= 4 ? '***' : `${phone.slice(0, 4)}****${phone.slice(-3)}`;
}

/**
 * Development / test sender. Logs the OTP and never sends a real SMS.
 * Live SMS delivery (Hubtel) is a Phase 6 (comms) deliverable.
 */
@Injectable()
export class LogOtpSender implements OtpSender {
  private readonly logger = new Logger('OtpSender');

  async send(phoneE164: string, code: string): Promise<void> {
    this.logger.log(`OTP for ${maskPhone(phoneE164)} is ${code} (log sender — no SMS sent)`);
  }
}

/** Delivers the OTP over the shared SMS gateway (Hubtel or Arkesel in production). */
class SmsOtpSender implements OtpSender {
  constructor(private readonly sms: SmsSender) {}

  async send(phoneE164: string, code: string): Promise<void> {
    await this.sms.send(phoneE164, `Your Sua verification code is ${code}. It expires shortly.`);
  }
}

export const otpSenderProvider: Provider = {
  provide: OTP_SENDER,
  inject: [AppConfigService, LogOtpSender, SMS_SENDER],
  useFactory: (
    config: AppConfigService,
    logSender: LogOtpSender,
    smsSender: SmsSender,
    // Anything other than 'log' delivers over whichever gateway SMS_SENDER selects,
    // so switching provider never means touching this wiring.
  ): OtpSender => (config.env.OTP_SENDER === 'log' ? logSender : new SmsOtpSender(smsSender)),
};
