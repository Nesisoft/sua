import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import type { PayoutProvider, TransferParams, TransferResult } from './payout-provider';

const CHANNEL_BANK_CODE: Record<string, string> = {
  mtn_momo: 'MTN',
  telecel_cash: 'VOD',
  airteltigo_money: 'ATL',
};

/**
 * Real Paystack Transfers: create a mobile-money recipient, then initiate the
 * transfer. Amounts are sent in the subunit (pesewas for GHS).
 */
@Injectable()
export class PaystackTransferClient implements PayoutProvider {
  readonly name = 'paystack';

  constructor(private readonly config: AppConfigService) {}

  private secret(): string {
    const key = this.config.env.PAYSTACK_SECRET_KEY;
    if (!key) {
      throw new ServiceUnavailableException('Paystack is not configured (PAYSTACK_SECRET_KEY missing)');
    }
    return key;
  }

  async transfer(params: TransferParams): Promise<TransferResult> {
    const recipient = await this.call<{ recipient_code: string }>('/transferrecipient', {
      type: 'mobile_money',
      name: params.momoNumber,
      account_number: params.momoNumber,
      bank_code: CHANNEL_BANK_CODE[params.channel] ?? 'MTN',
      currency: params.currency,
    });
    const transfer = await this.call<{ status: string; transfer_code: string }>('/transfer', {
      source: 'balance',
      amount: params.amountMinor,
      recipient: recipient.recipient_code,
      reference: params.reference,
      reason: 'Sua teacher payout',
    });
    const status =
      transfer.status === 'success' ? 'success' : transfer.status === 'failed' ? 'failed' : 'pending';
    return { status, providerRef: transfer.transfer_code, raw: transfer as Record<string, unknown> };
  }

  private async call<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.config.env.PAYSTACK_BASE_URL}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.secret()}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    let json: { status: boolean; message?: string; data: T };
    try {
      json = (await res.json()) as { status: boolean; message?: string; data: T };
    } catch {
      throw new BadGatewayException('Paystack returned a non-JSON response');
    }
    if (!res.ok || !json.status) {
      throw new BadGatewayException(json.message ?? `Paystack transfer failed (${res.status})`);
    }
    return json.data;
  }
}
