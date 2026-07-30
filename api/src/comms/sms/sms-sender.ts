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

/**
 * Arkesel SMS (v2). POSTs JSON to `/api/v2/sms/send` with an `api-key` header.
 * Chosen as an alternative to Hubtel because Arkesel's onboarding is self-serve.
 *
 * Error handling covers both of Arkesel's conventions: a non-2xx status (400/401/
 * 403/422/429/5xx) AND a 200 carrying a non-`success` body `status`.
 */
@Injectable()
export class ArkeselSmsSender implements SmsSender {
  readonly name = 'arkesel';
  private readonly logger = new Logger('SmsSender');

  constructor(private readonly config: AppConfigService) {}

  async send(toE164: string, body: string): Promise<SmsResult> {
    const { ARKESEL_SMS_URL, ARKESEL_API_KEY, ARKESEL_SENDER_ID } = this.config.env;
    if (!ARKESEL_API_KEY) {
      throw new Error('Arkesel SMS credentials are not configured (ARKESEL_API_KEY).');
    }
    // Arkesel documents Ghana recipients as `233XXXXXXXXX`; drop the E.164 "+".
    const recipient = toE164.startsWith('+') ? toE164.slice(1) : toE164;
    const res = await fetch(ARKESEL_SMS_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-key': ARKESEL_API_KEY },
      body: JSON.stringify({ sender: ARKESEL_SENDER_ID, message: body, recipients: [recipient] }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      data?: { id?: string } | { id?: string }[];
    };
    if (!res.ok) {
      throw new Error(`Arkesel SMS failed (${res.status}): ${json.message ?? JSON.stringify(json)}`);
    }
    // A 200 can still carry a failure status (e.g. insufficient balance).
    if (json.status && json.status !== 'success') {
      throw new Error(`Arkesel SMS rejected (${json.status}): ${json.message ?? 'no message'}`);
    }
    const entry = Array.isArray(json.data) ? json.data[0] : json.data;
    const providerRef = entry?.id;
    this.logger.log(`SMS sent via Arkesel to ${maskPhone(toE164)} (ref ${providerRef ?? 'n/a'})`);
    return { providerRef };
  }
}

export const smsSenderProvider: Provider = {
  provide: SMS_SENDER,
  inject: [AppConfigService, LogSmsSender, HubtelSmsSender, ArkeselSmsSender],
  useFactory: (
    config: AppConfigService,
    logSender: LogSmsSender,
    hubtelSender: HubtelSmsSender,
    arkeselSender: ArkeselSmsSender,
  ): SmsSender => {
    switch (config.env.SMS_SENDER) {
      case 'hubtel':
        return hubtelSender;
      case 'arkesel':
        return arkeselSender;
      default:
        return logSender;
    }
  },
};
