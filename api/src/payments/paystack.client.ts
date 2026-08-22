import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import type {
  InitializeParams,
  InitializeResult,
  PaymentProvider,
  VerifyResult,
} from './payment-provider';
import { fetchWithTimeout } from '../common/fetch-with-timeout';

interface PaystackEnvelope<T> {
  status: boolean;
  message?: string;
  data: T;
}

/** Real Paystack HTTP client. Amounts are sent in the currency subunit (pesewas for GHS). */
@Injectable()
export class PaystackClient implements PaymentProvider {
  readonly name = 'paystack';

  constructor(private readonly config: AppConfigService) {}

  private secret(): string {
    const key = this.config.env.PAYSTACK_SECRET_KEY;
    if (!key) {
      throw new ServiceUnavailableException('Paystack is not configured (PAYSTACK_SECRET_KEY missing)');
    }
    return key;
  }

  async initialize(params: InitializeParams): Promise<InitializeResult> {
    const json = await this.call<{ reference: string; authorization_url: string }>(
      'POST',
      '/transaction/initialize',
      {
        reference: params.reference,
        amount: params.amountMinor,
        currency: params.currency,
        email: params.email,
        metadata: params.metadata,
        callback_url: params.callbackUrl,
      },
    );
    return { reference: json.reference, authorizationUrl: json.authorization_url };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const json = await this.call<{ status: string; amount: number; channel?: string }>(
      'GET',
      `/transaction/verify/${encodeURIComponent(reference)}`,
    );
    return { status: json.status, amountMinor: json.amount, channel: json.channel, raw: json };
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetchWithTimeout(`${this.config.env.PAYSTACK_BASE_URL}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.secret()}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }, undefined, 'Paystack');
    let json: PaystackEnvelope<T>;
    try {
      json = (await res.json()) as PaystackEnvelope<T>;
    } catch {
      throw new BadGatewayException('Paystack returned a non-JSON response');
    }
    if (!res.ok || !json.status) {
      throw new BadGatewayException(json.message ?? `Paystack request failed (${res.status})`);
    }
    return json.data;
  }
}
