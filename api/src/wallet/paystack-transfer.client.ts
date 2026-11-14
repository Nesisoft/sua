import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import type { GatewayBalance, PayoutProvider, TransferParams, TransferResult } from './payout-provider';
import { fetchWithTimeout } from '../common/fetch-with-timeout';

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

  /**
   * `GET /balance` — what Paystack is holding, per currency.
   *
   * ⚠️ THE RESPONSE SHAPE IS NOT VERIFIED FROM THIS ENVIRONMENT. Both
   * api.paystack.co and paystack.com/docs are refused by the egress proxy here,
   * so this parser was written from the documented shape without being able to
   * confirm it against the live gateway.
   *
   * That is exactly why it is written to REFUSE rather than guess. It reads only
   * `data[].currency` + `data[].balance`, requires the amount to be a finite
   * non-negative integer, and returns `null` the moment anything is not as
   * expected. A treasury screen that shows a WRONG number is worse than one that
   * says it could not read — a wrong number gets acted on.
   *
   * The first live call is therefore the real verification: the admin treasury
   * card names the figure so it can be checked against the Paystack dashboard,
   * and `GET /admin/treasury` reports `readError` verbatim when this refuses.
   */
  async balance(currency: string): Promise<GatewayBalance | null> {
    if (!this.config.env.PAYSTACK_SECRET_KEY) return null; // not configured — not zero
    const res = await fetchWithTimeout(
      `${this.config.env.PAYSTACK_BASE_URL}/balance`,
      { headers: { authorization: `Bearer ${this.secret()}` } },
      undefined,
      'Paystack',
    );
    let json: { status?: boolean; message?: string; data?: unknown };
    try {
      json = (await res.json()) as typeof json;
    } catch {
      throw new BadGatewayException('Paystack returned a non-JSON balance response');
    }
    if (!res.ok || json.status === false) {
      throw new BadGatewayException(json.message ?? `Paystack balance read failed (${res.status})`);
    }
    return readBalance(json.data, currency);
  }

  /**
   * `GET /transfer/verify/:reference`. A 404 (or Paystack's `status:false` for an
   * unknown reference) means the transfer was never created — reported as `null`
   * so the caller may safely start a fresh attempt.
   */
  async verifyTransfer(reference: string): Promise<TransferResult | null> {
    const res = await fetchWithTimeout(
      `${this.config.env.PAYSTACK_BASE_URL}/transfer/verify/${encodeURIComponent(reference)}`,
      { headers: { authorization: `Bearer ${this.secret()}` } },
      undefined,
      'Paystack',
    );
    let json: { status: boolean; message?: string; data?: { status?: string; transfer_code?: string } };
    try {
      json = (await res.json()) as typeof json;
    } catch {
      throw new BadGatewayException('Paystack returned a non-JSON response');
    }
    if (res.status === 404 || (!json.status && !json.data)) {
      return null; // no such transfer — never reached the gateway
    }
    if (!res.ok) {
      throw new BadGatewayException(json.message ?? `Paystack transfer verify failed (${res.status})`);
    }
    const raw = json.data ?? {};
    // Paystack transfer states: success | failed | reversed | abandoned are
    // terminal; otherwise (pending, otp, received) it is still in flight.
    const status =
      raw.status === 'success'
        ? 'success'
        : raw.status === 'failed' || raw.status === 'reversed' || raw.status === 'abandoned'
          ? 'failed'
          : 'pending';
    return { status, providerRef: raw.transfer_code, raw: raw as Record<string, unknown> };
  }

  private async call<T>(path: string, body: unknown): Promise<T> {
    const res = await fetchWithTimeout(`${this.config.env.PAYSTACK_BASE_URL}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.secret()}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }, undefined, 'Paystack');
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


/**
 * Pull one currency's balance out of Paystack's `data` payload.
 *
 * Deliberately strict and side-effect free so it can be unit-tested against
 * every shape a live gateway might return, including the ones this environment
 * cannot reach to confirm. Anything unrecognised is `null` — never a guess, and
 * never a coerced NaN.
 */
export function readBalance(data: unknown, currency: string): GatewayBalance | null {
  const rows = Array.isArray(data) ? data : null;
  if (!rows) return null;
  const want = currency.toUpperCase();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const r = row as { currency?: unknown; balance?: unknown };
    if (typeof r.currency !== 'string' || r.currency.toUpperCase() !== want) continue;
    const amount = r.balance;
    // Integer minor units only. A float, a numeric string or a negative would
    // each be a different field than the one meant, and silently believing it
    // would put a fabricated figure on a treasury screen.
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0) return null;
    return { currency: want, amountMinor: amount };
  }
  return null;
}

/**
 * Paystack's fee on a transfer, in minor units — or `null` when none can be
 * trusted.
 *
 * Paystack takes this from the balance ON TOP of the amount sent (it checks for
 * "amount plus transfer fee" before sending), and the ledger only ever recorded
 * the amount — so without booking it the treasury drift grows by one fee per
 * payout until it means nothing.
 *
 * ⚠️ `fee_charged` is the field Paystack's transfer docs show in their verify
 * sample, but the docs themselves are refused by the egress proxy here, so it
 * could not be read in full. Hence the same rule as `gatewayFeeMinor` on the
 * charge side: REFUSE rather than guess. Only a safe, non-negative integer
 * strictly below the amount sent is a fee; anything else is a different field or
 * a unit mix-up, and booking it would take real money off Sua's revenue on every
 * payout. The treasury card names the total booked, which is how the first live
 * payout confirms this.
 */
export function transferFeeMinor(raw: unknown, amountMinor: number): number | null {
  if (!raw || typeof raw !== 'object') return null;
  const fee = (raw as { fee_charged?: unknown }).fee_charged;
  if (fee === null || fee === undefined) return null;
  if (typeof fee !== 'number' || !Number.isSafeInteger(fee) || fee < 0) return null;
  if (fee >= amountMinor) return null;
  return fee;
}
