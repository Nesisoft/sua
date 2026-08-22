import { Injectable, Logger, Provider } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { maskPhone } from '../../common/mask-phone';
import { fetchWithTimeout } from '../../common/fetch-with-timeout';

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

/**
 * Credentials are pasted into a hosting dashboard by hand, and a stray trailing
 * newline or space silently corrupts the Basic-auth header / API-key header —
 * surfacing as an opaque "invalid api key credentials" rejection from the
 * gateway. Trim on read so a copy-paste artefact can't cost an outage.
 */
function cred(value: string): string {
  return value.trim();
}

/**
 * Hubtel's documented body-level status codes. Only used when the response omits
 * `statusDescription`, so an operator never has to look a bare number up.
 */
const HUBTEL_STATUS: Record<number, string> = {
  1: 'invalid destination address (recipient number)',
  2: 'invalid source address (check the Sender ID is approved and ≤11 chars)',
  3: 'message body too long',
  4: 'message not routable on the Hubtel gateway',
  5: 'invalid delivery time',
  6: 'message content rejected or invalid',
  7: 'one or more parameters are not allowed',
  8: 'one or more parameters are not valid',
  12: 'payment required — fund the Hubtel account',
  100: 'general invalid request (malformed or empty body)',
};

function hubtelStatusHint(status: number): string {
  return HUBTEL_STATUS[status] ?? 'no description';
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
 * Hubtel **SMS for Business** — "Simple SEND SMS POST":
 * `POST https://sms.hubtel.com/v1/messages/send`, HTTP Basic auth
 * (clientId:clientSecret), JSON body `{ From, To, Content }`. Uses global fetch —
 * no new dependency.
 *
 * ⚠️ Hubtel publishes TWO different SMS platforms, and the accounts are NOT
 * interchangeable. The retail/consumer docs describe `smsc.hubtel.com` with a
 * lowercase `{ from, to, content }` body; the **business** platform (the one our
 * Programmable SMS API keys belong to) is `sms.hubtel.com` with a **PascalCase**
 * body. Sending business credentials to the retail host is rejected as
 * `status 100 — "invalid api key credentials"`, which reads like a bad key but is
 * really the wrong platform. Do not "fix" the host or the casing back.
 *
 * POST (not the GET variant) is deliberate: the GET form puts the client secret in
 * the query string, where it leaks into proxy/access logs.
 *
 * The documented success is **HTTP 201** with `status: 0`; `To` is the MSISDN
 * WITHOUT a leading "+" (`233XXXXXXXXX`), and `From` is the approved Sender ID
 * (≤11 alphanumeric characters).
 */
@Injectable()
export class HubtelSmsSender implements SmsSender {
  readonly name = 'hubtel';
  private readonly logger = new Logger('SmsSender');

  constructor(private readonly config: AppConfigService) {}

  async send(toE164: string, body: string): Promise<SmsResult> {
    const env = this.config.env;
    const clientId = cred(env.HUBTEL_CLIENT_ID);
    const clientSecret = cred(env.HUBTEL_CLIENT_SECRET);
    if (!clientId || !clientSecret) {
      throw new Error('Hubtel SMS credentials are not configured (HUBTEL_CLIENT_ID/SECRET).');
    }
    const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    // Documented as `233XXXXXXXXX` — the business platform takes a bare MSISDN.
    const to = toE164.startsWith('+') ? toE164.slice(1) : toE164;
    const res = await fetchWithTimeout(cred(env.HUBTEL_SMS_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Basic ${auth}` },
      body: JSON.stringify({ From: cred(env.HUBTEL_SENDER_ID), To: to, Content: body }),
    }, undefined, 'Hubtel');
    const json = (await res.json().catch(() => ({}))) as {
      messageId?: string;
      status?: number;
      statusDescription?: string | null;
    };
    // Success is 200 or **201 Created** — both are res.ok.
    if (!res.ok) {
      throw new Error(`Hubtel SMS failed (${res.status}): ${JSON.stringify(json)}`);
    }
    // Hubtel returns `status: 0` on acceptance, but a 201 can still carry a
    // rejection (100 malformed, 1 bad destination, 2 bad sender ID, 12 unfunded).
    // Without this it would look like success and silently strand the OTP.
    if (typeof json.status === 'number' && json.status !== 0) {
      throw new Error(
        `Hubtel SMS rejected (status ${json.status}): ${
          json.statusDescription ?? hubtelStatusHint(json.status)
        }`,
      );
    }
    this.logger.log(`SMS sent via Hubtel to ${maskPhone(toE164)} (ref ${json.messageId ?? 'n/a'})`);
    return { providerRef: json.messageId };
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
    const env = this.config.env;
    const apiKey = cred(env.ARKESEL_API_KEY);
    if (!apiKey) {
      throw new Error('Arkesel SMS credentials are not configured (ARKESEL_API_KEY).');
    }
    // Arkesel documents Ghana recipients as `233XXXXXXXXX`; drop the E.164 "+".
    const recipient = toE164.startsWith('+') ? toE164.slice(1) : toE164;
    const res = await fetchWithTimeout(cred(env.ARKESEL_SMS_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-key': apiKey },
      body: JSON.stringify({
        sender: cred(env.ARKESEL_SENDER_ID),
        message: body,
        recipients: [recipient],
      }),
    }, undefined, 'Arkesel');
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
