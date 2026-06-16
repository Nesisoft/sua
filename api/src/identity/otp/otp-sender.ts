import { Injectable, Logger, Provider } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';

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

export const otpSenderProvider: Provider = {
  provide: OTP_SENDER,
  inject: [AppConfigService, LogOtpSender],
  useFactory: (config: AppConfigService, logSender: LogOtpSender): OtpSender => {
    switch (config.env.OTP_SENDER) {
      case 'log':
        return logSender;
      case 'hubtel':
        throw new Error('OTP_SENDER=hubtel is not available until Phase 6 (comms).');
      default:
        return logSender;
    }
  },
};
