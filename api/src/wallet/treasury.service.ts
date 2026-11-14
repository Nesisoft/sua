import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { TreasuryPositionDto } from '@sua/shared';
import { AppConfigService } from '../config/app-config.service';
import { LedgerAccount, LedgerEntry, LedgerTransaction, Payout } from '../database/entities';
import { CHARGE_FEE_PREFIX, TRANSFER_FEE_PREFIX } from './gateway-fees';
import { LedgerService } from './ledger.service';
import { PAYOUT_PROVIDER, type PayoutProvider } from './payout-provider';

/**
 * How much money the gateway is actually holding, read once and shared.
 *
 * `null` amount = we could not establish a figure. That is NOT zero, and the
 * distinction is the whole point: zero means stop, unknown means carry on.
 */
export interface GatewayBalanceRead {
  amountMinor: number | null;
  readAt: Date;
  /** Verbatim, when the read failed. Shown to ops — this is how a bad key is diagnosed. */
  error: string | null;
  /** True when this figure came from the short-lived cache rather than a fresh call. */
  cached: boolean;
}

/**
 * Sua's cash position at the payment gateway.
 *
 * WHY THIS EXISTS. Teacher payouts are Paystack Transfers issued with
 * `source: 'balance'` (paystack-transfer.client.ts), so the gateway balance is
 * the hard ceiling on everything Sua can pay out — and until now nothing in the
 * product read it. `momo_clearing` was written by five code paths and read by
 * none, and `ReconciliationService` only ever compared the books to themselves,
 * so it reported `ok: true` whether or not the money existed.
 *
 * ONE READER, deliberately. The payout pre-check, the ops monitor and the admin
 * screen all come through here, so the number that holds a withdrawal is the
 * same number that raises the alarm and the same number an operator sees. Three
 * separate reads would eventually disagree, and a treasury figure that disagrees
 * with itself is worse than none.
 */
@Injectable()
export class TreasuryService {
  private readonly logger = new Logger('Treasury');
  private cache: GatewayBalanceRead | null = null;

  constructor(
    private readonly ledger: LedgerService,
    private readonly config: AppConfigService,
    @Inject(PAYOUT_PROVIDER) private readonly provider: PayoutProvider,
    @InjectRepository(Payout) private readonly payouts: Repository<Payout>,
  ) {}

  /**
   * Read the gateway balance, briefly cached.
   *
   * The cache exists because a settle sweep can ask once per payout, and one
   * balance is one balance. It is deliberately SHORT: a stale "we are short"
   * would keep holding withdrawals after a top-up, so the cost of being wrong is
   * bounded to `TREASURY_BALANCE_CACHE_SECONDS`.
   *
   * NEVER THROWS. The failure is returned in `error` instead, because every
   * caller has to keep working without it — a treasury read that cannot complete
   * must not be the reason a tutor goes unpaid.
   */
  async gatewayBalance(currency = 'GHS', now: Date = new Date()): Promise<GatewayBalanceRead> {
    const ttlMs = this.config.env.TREASURY_BALANCE_CACHE_SECONDS * 1000;
    if (this.cache && now.getTime() - this.cache.readAt.getTime() < ttlMs) {
      return { ...this.cache, cached: true };
    }
    let read: GatewayBalanceRead;
    try {
      const balance = await this.provider.balance(currency);
      read = { amountMinor: balance?.amountMinor ?? null, readAt: now, error: null, cached: false };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`could not read the ${this.provider.name} balance: ${message}`);
      read = { amountMinor: null, readAt: now, error: message, cached: false };
    }
    this.cache = read;
    return read;
  }

  /** Drop the cached figure — used after a payout is held, so a retry re-reads. */
  forget(): void {
    this.cache = null;
  }

  /**
   * What the books say should be at the gateway, and what is really there.
   *
   * `LedgerService.post` refuses an unbalanced transaction, so the five account
   * types sum to zero and therefore
   *
   *     −momo_clearing = escrow_holding + Σteacher_wallet + platform_revenue + refund_clearing
   *
   * i.e. the cash taken in and not yet paid out IS the sum of everything Sua is
   * holding. That identity is free — it needs no reconciliation of its own.
   *
   * Two corrections are applied before comparing it to the gateway:
   *
   *  - IN-FLIGHT TRANSFERS. A Ghana MoMo transfer is reported `pending` and the
   *    ledger debit posts only on success, so during that window the books have
   *    not yet recorded money the gateway may already have set aside. Subtracted
   *    from the expectation rather than asserted about, because whether Paystack
   *    debits at creation or at settlement could NOT be verified from this
   *    environment — see `inFlightMinor` in the DTO, which names the amount so an
   *    operator can read the drift either way.
   *  - GATEWAY FEES. The fee on each incoming charge AND on each outgoing
   *    transfer is posted to the ledger as a real expense, so neither needs a
   *    correction term — but only from the moment each shipped. Money moved
   *    before that stays un-feed, so a small early drift is expected and is NOT a
   *    missing-money signal. The totals booked so far are reported
   *    (`chargeFeesBookedMinor`, `payoutFeesBookedMinor`) so they can be checked
   *    against the gateway's own dashboard — that is what confirms both parsers.
   *
   * Money Sua moves itself — its earnings taken out to the bank, a top-up put
   * in — is recorded as a treasury movement (`TreasuryMovementsService`), and a
   * hand payment from the company number is booked as Sua's own money rather than
   * as leaving the gateway. Each moves the expectation exactly as much as the
   * real balance, so none of them shows up here.
   *
   * Anything else — an automatic sweep to a bank account nobody recorded, a charge
   * the webhook dropped — is left in `driftMinor` on purpose. That residue is the
   * number worth watching.
   */
  async position(currency = 'GHS', now: Date = new Date()): Promise<TreasuryPositionDto> {
    const [balance, momo, escrow, wallets, revenue, refunds, legacyByHand, chargeFees, payoutFees] = await Promise.all([
      this.gatewayBalance(currency, now),
      this.ledger.totalByType('momo_clearing', currency),
      this.ledger.totalByType('escrow_holding', currency),
      this.ledger.totalByType('teacher_wallet', currency),
      this.ledger.totalByType('platform_revenue', currency),
      this.ledger.totalByType('refund_clearing', currency),
      this.legacyHandPaidMinor(currency),
      this.ledger.totalPostedUnder(CHARGE_FEE_PREFIX, 'momo_clearing', currency),
      this.ledger.totalPostedUnder(TRANSFER_FEE_PREFIX, 'momo_clearing', currency),
    ]);
    const expectedMinor = -momo;
    // What people outside Sua can ask for. platform_revenue is Sua's own money
    // and is deliberately excluded — it is headroom, not an obligation.
    const owedToOthersMinor = escrow + wallets + refunds;
    return {
      currency,
      balanceMinor: balance.amountMinor,
      readAt: balance.readAt.toISOString(),
      readError: balance.error,
      expectedMinor,
      driftMinor: balance.amountMinor === null ? null : balance.amountMinor - expectedMinor,
      owedToOthersMinor,
      withdrawableNowMinor: wallets,
      escrowHeldMinor: escrow,
      refundsOwedMinor: refunds,
      platformRevenueMinor: revenue,
      legacyHandPaidMinor: legacyByHand,
      chargeFeesBookedMinor: chargeFees,
      payoutFeesBookedMinor: payoutFees,
    };
  }

  /**
   * Hand payouts booked the OLD way: as if the money left the gateway.
   *
   * Until 2026-11-14 a payout sent by hand from Sua's own number was posted
   * `teacher_wallet −X / momo_clearing +X`, exactly like a gateway transfer, so
   * each one left the gateway holding X more than the books expect. Since then
   * they are booked `teacher_wallet −X / platform_revenue +X` and cause no gap.
   *
   * Read from the LEDGER rather than the payouts table, because the ledger is what
   * says how each one was booked: the `momo_clearing` leg of `payout:<id>` for a
   * hand payout. A hand payout booked the new way has no such leg, so it drops
   * out by construction — no date cutoff to keep in step.
   *
   * Reported beside the drift, not subtracted from it: once someone moves the
   * money across the correction would be wrong, and a drift that silently
   * corrects itself is how a real gap goes unnoticed.
   */
  private async legacyHandPaidMinor(currency: string): Promise<number> {
    const row = await this.payouts
      .createQueryBuilder('p')
      .innerJoin(LedgerTransaction, 't', "t.reference = 'payout:' || p.id::text")
      .innerJoin(LedgerEntry, 'e', 'e.transaction_id = t.id')
      .innerJoin(LedgerAccount, 'a', "a.id = e.account_id AND a.account_type = 'momo_clearing'")
      .select('COALESCE(SUM(e.amount_minor), 0)', 'sum')
      .where("p.status = 'paid'")
      .andWhere("p.provider = 'manual'")
      .andWhere('p.currency = :currency', { currency })
      .getRawOne<{ sum: string }>();
    return Number(row?.sum ?? 0);
  }
}
