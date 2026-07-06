import { Injectable, Logger, Provider } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';

/**
 * Outbound SMS gateway abstraction (Phase 6). Real impl = Hubtel; the dev/test
 * default logs only. Mirrors the OtpSender / PayoutProvider patterns: an
 * interface + a DI symbol + an env-gated factory. Also reused by identity for
 * OTP delivery once OTP_SENDER=hubtel.
 */
export interface SmsResult {
  providerRef?: string;
}

export interface SmsSender {
  readonly name: string;
  /** Send an SMS. Throws on a hard failure so callers can fall back / retry. */
  send(toE164: string, body: string): Promise<SmsResult>;
}

export const SMS_SENDER = Symbol('SMS_SENDER');

function maskPhone(phone: string): string {
  return phone.length <= 4 ? '***' : `${phone.slice(0, 4)}****${phone.slice(-3)}`;
}

/** Development / test sender. Logs the message and never sends a real SMS. */
@Injectable()
export class LogSmsSender implements SmsSender {
  readonly name = 'log';
  private readonly logger = new Logger('SmsSender');

  async send(toE164: string, body: string): Promise<SmsResult> {
    this.logger.log(`SMS to ${maskPhone(toE164)}: ${body} (log sender — no SMS sent)`);
    return { providerRef: `log_${Date.now()}` };
  }
}

/**
 * Hubtel SMS. POSTs JSON to the Hubtel send endpoint with HTTP Basic auth
 * (clientId:clientSecret). Uses global fetch — no new dependency.
 */
@Injectable()
export class HubtelSmsSender implements SmsSender {
  readonly name = 'hubtel';
  private readonly logger = new Logger('SmsSender');

  constructor(private readonly config: AppConfigService) {}

  async send(toE164: string, body: string): Promise<SmsResult> {
    const { HUBTEL_SMS_URL, HUBTEL_CLIENT_ID, HUBTEL_CLIENT_SECRET, HUBTEL_SENDER_ID } =
      this.config.env;
    if (!HUBTEL_CLIENT_ID || !HUBTEL_CLIENT_SECRET) {
      throw new Error('Hubtel SMS credentials are not configured (HUBTEL_CLIENT_ID/SECRET).');
    }
    const auth = Buffer.from(`${HUBTEL_CLIENT_ID}:${HUBTEL_CLIENT_SECRET}`).toString('base64');
    const res = await fetch(HUBTEL_SMS_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Basic ${auth}` },
      body: JSON.stringify({ From: HUBTEL_SENDER_ID, To: toE164, Content: body }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Hubtel SMS failed (${res.status}): ${text}`);
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const providerRef =
      (json.messageId as string) ?? (json.MessageId as string) ?? (json.rate ? undefined : undefined);
    this.logger.log(`SMS sent via Hubtel to ${maskPhone(toE164)} (ref ${providerRef ?? 'n/a'})`);
    return { providerRef };
  }
}

export const smsSenderProvider: Provider = {
  provide: SMS_SENDER,
  inject: [AppConfigService, LogSmsSender, HubtelSmsSender],
  useFactory: (
    config: AppConfigService,
    logSender: LogSmsSender,
    hubtelSender: HubtelSmsSender,
  ): SmsSender => (config.env.SMS_SENDER === 'hubtel' ? hubtelSender : logSender),
};
