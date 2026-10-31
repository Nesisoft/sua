import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import type { PayoutDto, PayoutPreferenceDto } from '@sua/shared';
import { AppConfigService } from '../config/app-config.service';
import { Payout, PayoutPreference } from '../database/entities';
import { NotificationsService } from '../comms/notifications.service';
import { LedgerService } from './ledger.service';
import { PAYOUT_PROVIDER, type PayoutProvider } from './payout-provider';
import { TreasuryService } from './treasury.service';
import { RequestPayoutDto } from './dto/request-payout.dto';
import { UpdatePayoutPreferenceDto } from './dto/update-payout-preference.dto';

@Injectable()
export class PayoutService {
  private readonly logger = new Logger('Payouts');

  constructor(
    @InjectRepository(Payout) private readonly payouts: Repository<Payout>,
    @InjectRepository(PayoutPreference)
    private readonly preferences: Repository<PayoutPreference>,
    private readonly ledger: LedgerService,
    private readonly config: AppConfigService,
    @Inject(PAYOUT_PROVIDER) private readonly provider: PayoutProvider,
    private readonly notifications: NotificationsService,
    private readonly treasury: TreasuryService,
  ) {}

  // --- preferences ---

  async getPreference(teacherId: string): Promise<PayoutPreferenceDto> {
    const pref = await this.preferences.findOne({ where: { teacherId } });
    return {
      autoWithdraw: pref?.autoWithdraw ?? false,
      thresholdMinor: pref?.thresholdMinor ?? 20000,
      momoNumber: pref?.momoNumber ?? null,
      momoChannel: pref?.momoChannel ?? 'mtn_momo',
    };
  }

  async updatePreference(
    teacherId: string,
    dto: UpdatePayoutPreferenceDto,
  ): Promise<PayoutPreferenceDto> {
    const pref =
      (await this.preferences.findOne({ where: { teacherId } })) ??
      this.preferences.create({ teacherId });
    if (dto.autoWithdraw !== undefined) pref.autoWithdraw = dto.autoWithdraw;
    if (dto.thresholdMinor !== undefined) pref.thresholdMinor = dto.thresholdMinor;
    if (dto.momoNumber !== undefined) pref.momoNumber = dto.momoNumber;
    if (dto.momoChannel !== undefined) pref.momoChannel = dto.momoChannel;
    await this.preferences.save(pref);
    return this.getPreference(teacherId);
  }

  // --- withdrawals ---

  async request(teacherId: string, dto: RequestPayoutDto): Promise<PayoutDto> {
    const pref = await this.preferences.findOne({ where: { teacherId } });
    const momoNumber = dto.momoNumber ?? pref?.momoNumber;
    if (!momoNumber) {
      throw new BadRequestException('No MoMo number on file; provide one or set a payout preference');
    }
    if (dto.amountMinor <= 0) {
      throw new BadRequestException('Amount must be positive');
    }
    // Reserve under a wallet-row lock so two concurrent requests can't both spend
    // the same balance (over-withdraw). The payout row, once created, counts as
    // in-flight for any concurrent caller.
    const payout = await this.payouts.manager.transaction(async (m) => {
      const available = await this.availableBalance(teacherId, m);
      if (dto.amountMinor > available) {
        throw new BadRequestException('Insufficient wallet balance');
      }
      return m.save(
        m.create(Payout, {
          teacherId,
          amountMinor: dto.amountMinor,
          currency: 'GHS',
          channel: dto.channel ?? pref?.momoChannel ?? 'mtn_momo',
          momoNumber,
          status: 'requested',
          isAuto: false,
        }),
      );
    });
    await this.process(payout);
    return this.toDto(await this.payouts.findOneByOrFail({ id: payout.id }));
  }

  /**
   * Withdrawable balance = settled wallet balance MINUS payouts already in flight
   * (`requested`/`processing` — their ledger debit only posts on transfer success,
   * so the raw balance still includes them). Read under a `FOR UPDATE` lock on the
   * wallet row so concurrent callers serialise and can't double-spend. Must run
   * inside a transaction. (An admin-retried `failed` payout is re-processed on the
   * same reserved amount, so it isn't double-counted here.)
   */
  private async availableBalance(teacherId: string, m: EntityManager): Promise<number> {
    const balance = await this.ledger.lockBalance('teacher_wallet', teacherId, 'GHS', m);
    const row = await m
      .createQueryBuilder(Payout, 'p')
      .select('COALESCE(SUM(p.amount_minor), 0)', 'sum')
      .where('p.teacher_id = :teacherId', { teacherId })
      .andWhere("p.status IN ('requested', 'processing')")
      .getRawOne<{ sum: string }>();
    return balance - Number(row?.sum ?? 0);
  }

  /**
   * The gateway reference for a payout's CURRENT attempt.
   *
   * Deterministic on purpose: it is how an attempt is found again after a crash,
   * a timeout or a missed webhook. The attempt number only advances when the
   * previous attempt is known to be dead, so a given reference maps to at most
   * one real transfer.
   */
  private referenceFor(payout: Payout): string {
    return `payout:${payout.id}:${payout.attemptCount}`;
  }

  /**
   * Start ONE new transfer attempt.
   *
   * Only call this when the payout has no live attempt at the gateway. A payout
   * already in flight is resolved by `reconcileInFlight`, never re-sent: Paystack
   * reports normal Ghana MoMo transfers as `pending`, so re-sending on a timer is
   * how one withdrawal leaves the bank several times while the ledger — posted
   * once under the stable `payout:<id>` reference — still reconciles to zero and
   * hides it.
   */
  async process(payout: Payout): Promise<void> {
    // Ask the treasury BEFORE touching the row. A platform-funding problem is not
    // this payout's attempt to spend, so it must not consume one.
    const shortfall = await this.fundingShortfall(payout);
    if (shortfall !== null) {
      await this.holdForFunding(payout, shortfall);
      return;
    }
    payout.status = 'processing';
    payout.attemptCount += 1;
    payout.provider = this.provider.name;
    await this.payouts.save(payout);
    try {
      const result = await this.provider.transfer({
        reference: this.referenceFor(payout),
        amountMinor: payout.amountMinor,
        currency: payout.currency,
        momoNumber: payout.momoNumber,
        channel: payout.channel,
      });
      await this.applyResult(payout, result.status, result.providerRef ?? null);
    } catch (err) {
      // AMBIGUOUS: the gateway may or may not have created the transfer before
      // this threw. Never treat it as a clean failure — leave it in flight and
      // let reconcileInFlight ask the gateway what actually happened.
      payout.lastError = err instanceof Error ? err.message : 'Transfer error';
      await this.payouts.save(payout);
      this.logger.warn(`payout ${payout.id} attempt ${payout.attemptCount} unresolved: ${payout.lastError}`);
    }
  }

  /** Apply a known gateway outcome to a payout. Idempotent on the ledger reference. */
  private async applyResult(
    payout: Payout,
    status: 'success' | 'pending' | 'failed',
    providerRef: string | null,
  ): Promise<void> {
    if (providerRef) payout.providerRef = providerRef;
    if (status === 'success') {
      if (payout.status !== 'paid') {
        await this.ledger.post(
          `payout:${payout.id}`,
          [
            { account: { type: 'teacher_wallet', ownerId: payout.teacherId }, amountMinor: -payout.amountMinor },
            { account: { type: 'momo_clearing' }, amountMinor: payout.amountMinor },
          ],
          { description: 'Teacher payout', currency: payout.currency },
        );
      }
      payout.status = 'paid';
      payout.completedAt = new Date();
      payout.lastError = null;
      await this.payouts.save(payout);
      await this.notifications.record({
        userId: payout.teacherId,
        template: 'payout_paid',
        payload: { payoutId: payout.id, amountMinor: payout.amountMinor, currency: payout.currency },
      });
      return;
    }
    if (status === 'failed') {
      await this.fail(payout, 'Provider reported a failed transfer');
      return;
    }
    await this.payouts.save(payout); // pending — stays 'processing' until reconciled
  }

  private async fail(payout: Payout, message: string): Promise<void> {
    // Keep whatever the gateway actually said. This used to overwrite it, so the
    // one line explaining WHY a payout died was destroyed at the moment it
    // reached the manual queue — the moment a human finally looks at it.
    payout.lastError =
      payout.lastError && payout.lastError !== message
        ? `${message} (last gateway error: ${payout.lastError})`
        : message;
    payout.status =
      payout.attemptCount >= this.config.env.PAYOUT_MAX_ATTEMPTS ? 'failed' : 'processing';
    await this.payouts.save(payout);
    if (payout.status === 'failed') {
      this.logger.warn(`payout ${payout.id} moved to the manual fallback queue: ${message}`);
      // The tutor's money is safe but it did not arrive — they need to know, and
      // usually the fix (a wrong MoMo number) is theirs to make.
      await this.notifications.record({
        userId: payout.teacherId,
        template: 'payout_failed',
        payload: { payoutId: payout.id, amountMinor: payout.amountMinor, currency: payout.currency },
      });
    }
  }

  /**
   * Resolve every in-flight payout by ASKING the gateway, and only re-attempt the
   * ones it has no record of (the scheduled auto-payouts job).
   *
   * This replaces a loop that blindly re-issued `transfer()` for every
   * `processing` row every hour.
   */
  async reconcileInFlight(): Promise<number> {
    const inFlight = await this.payouts.find({ where: { status: 'processing' } });
    let resolved = 0;
    for (const p of inFlight) {
      try {
        // attemptCount 0 means nothing was ever sent under any reference — the
        // shape a funding hold leaves. Asking the gateway about a transfer that
        // cannot exist is a wasted call on every sweep, for every held payout.
        const result = p.attemptCount === 0 ? null : await this.provider.verifyTransfer(this.referenceFor(p));
        if (!result) {
          // The gateway never saw this reference, so no money is in motion and a
          // fresh attempt cannot duplicate one.
          if (p.attemptCount >= this.config.env.PAYOUT_MAX_ATTEMPTS) {
            await this.fail(p, 'Transfer never reached the gateway');
          } else {
            await this.process(p);
          }
          resolved++;
          continue;
        }
        if (result.status === 'pending') continue; // still moving — wait, never re-send
        await this.applyResult(p, result.status, result.providerRef ?? null);
        // A confirmed failure frees the payout for a new attempt under a new
        // reference; `fail` keeps it `processing` until the attempt cap.
        if (result.status === 'failed' && p.status === 'processing') {
          await this.process(p);
        }
        resolved++;
      } catch (err) {
        this.logger.warn(
          `could not verify payout ${p.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return resolved;
  }

  /** @deprecated Name kept for the scheduler; reconciles rather than re-sending. */
  retryDue(): Promise<number> {
    return this.reconcileInFlight();
  }

  /**
   * Apply a Paystack `transfer.*` webhook. The cheap path — without it a pending
   * MoMo transfer is only resolved by the hourly verify sweep.
   */
  async applyTransferWebhook(event: string, reference: string, providerRef?: string): Promise<void> {
    const payoutId = /^payout:([0-9a-f-]{36}):/i.exec(reference)?.[1];
    if (!payoutId) return; // not one of ours
    const payout = await this.payouts.findOne({ where: { id: payoutId } });
    if (!payout) {
      this.logger.warn(`transfer webhook for unknown payout ${payoutId}`);
      return;
    }
    if (event === 'transfer.success') {
      await this.applyResult(payout, 'success', providerRef ?? null);
      return;
    }
    if (event === 'transfer.failed') {
      await this.applyResult(payout, 'failed', providerRef ?? null);
      return;
    }
    if (event === 'transfer.reversed') {
      // Money came back. If the debit was already posted, post the inverse so the
      // teacher's balance reflects funds they never received. There is no
      // `reversed` payout status in the schema, so it lands in the manual queue.
      if (payout.status === 'paid') {
        await this.ledger.post(
          `payout:reverse:${payout.id}`,
          [
            { account: { type: 'momo_clearing' }, amountMinor: -payout.amountMinor },
            { account: { type: 'teacher_wallet', ownerId: payout.teacherId }, amountMinor: payout.amountMinor },
          ],
          { description: 'Teacher payout reversed by gateway', currency: payout.currency },
        );
      }
      payout.status = 'failed';
      payout.completedAt = null;
      payout.lastError = 'Reversed by the gateway';
      await this.payouts.save(payout);
      this.logger.warn(`payout ${payout.id} was reversed by the gateway`);
    }
  }

  /**
   * How far short the gateway is for this payout, or `null` to go ahead.
   *
   * FAILS OPEN, and that is the design. `null` covers three cases: the balance
   * is enough, the gateway cannot report one (unconfigured, or a currency it
   * does not list), and the read itself failed. Only a confident figure that is
   * genuinely below the amount holds a withdrawal — because the alternative is
   * that one flaky HTTP call stops every tutor on the platform being paid, which
   * is a far worse failure than sending a transfer the gateway then refuses.
   * (Same reasoning as the re-consent gate: a network call must not become "the
   * app is broken".)
   */
  private async fundingShortfall(payout: Payout): Promise<number | null> {
    const read = await this.treasury.gatewayBalance(payout.currency);
    if (read.amountMinor === null) return null; // cannot say → send anyway
    return read.amountMinor < payout.amountMinor ? payout.amountMinor - read.amountMinor : null;
  }

  /**
   * Park a payout until Sua has the money, without spending anything it owns.
   *
   * WHAT THIS REPLACES. An empty gateway balance used to run like this: the
   * transfer was refused, `process()` treated the refusal as ambiguous and left
   * the payout `processing`, the hourly sweep re-sent it, and all
   * `PAYOUT_MAX_ATTEMPTS` burned inside about four hours on a condition that had
   * nothing to do with the payout. The tutor was then sent `payout_failed`,
   * whose copy tells them to check their MoMo number. Worse, `availableBalance`
   * reserves only `requested`/`processing`, so a `failed` payout released the
   * tutor's balance again and `autoWithdrawDue` minted a fresh one on the next
   * tick — an unbounded loop, one critical SMS per cycle, forever, against the
   * same gateway budget interactive OTP logins share.
   *
   * So: stay `processing` (which reserves the balance, so no duplicate is ever
   * minted and the existing sweep keeps the payout moving), leave `attemptCount`
   * alone, say nothing to the tutor — they did nothing wrong and there is nothing
   * they can do — and tell the operators, who can.
   */
  private async holdForFunding(payout: Payout, shortfallMinor: number): Promise<void> {
    const alreadyHeld = payout.status === 'processing' && payout.attemptCount === 0;
    payout.status = 'processing';
    payout.provider = this.provider.name;
    payout.lastError = `Waiting for platform funding — the ${this.provider.name} balance is short by ${shortfallMinor}`;
    await this.payouts.save(payout);
    // Drop the cached figure so a top-up is picked up on the next sweep rather
    // than after the cache expires.
    this.treasury.forget();
    // Once per hold, not once per sweep: the monitor is the alerting surface and
    // a line repeated every hour for the same parked payout is just noise.
    if (!alreadyHeld) {
      this.logger.warn(
        `payout ${payout.id} held for platform funding: short by ${shortfallMinor} ${payout.currency}`,
      );
    }
  }

  /** Payouts parked by `holdForFunding` — nothing was sent, nothing was spent. */
  async listHeldForFunding(): Promise<Payout[]> {
    return this.payouts.find({ where: { status: 'processing', attemptCount: 0 } });
  }

  /** Auto-withdraw for teachers over their threshold. */
  async autoWithdrawDue(): Promise<number> {
    const prefs = await this.preferences.find({ where: { autoWithdraw: true } });
    let count = 0;
    for (const pref of prefs) {
      const momoNumber = pref.momoNumber;
      if (!momoNumber) continue;
      // Same reservation as a manual request: lock the wallet row and withdraw the
      // AVAILABLE balance (net of in-flight payouts), never the raw balance.
      const payout = await this.payouts.manager.transaction(async (m) => {
        const available = await this.availableBalance(pref.teacherId, m);
        if (available < pref.thresholdMinor || available <= 0) return null;
        return m.save(
          m.create(Payout, {
            teacherId: pref.teacherId,
            amountMinor: available,
            currency: 'GHS',
            channel: pref.momoChannel,
            momoNumber,
            status: 'requested',
            isAuto: true,
          }),
        );
      });
      if (payout) {
        await this.process(payout);
        count++;
      }
    }
    return count;
  }

  /**
   * Manual fallback re-trigger (admin) on a stuck/failed payout.
   *
   * Checks with the gateway before sending anything. `attemptCount` is never
   * reset — it is what makes each reference unique, so rewinding it would point a
   * "retry" at a reference the gateway may already be holding, and pay the
   * teacher twice.
   */
  async adminRetry(payoutId: string): Promise<PayoutDto> {
    const payout = await this.payouts.findOne({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Payout not found');
    if (payout.status === 'paid') {
      throw new BadRequestException('Payout already paid');
    }
    const existing = await this.provider.verifyTransfer(this.referenceFor(payout));
    if (existing?.status === 'success') {
      // It actually went through — record it rather than sending again.
      await this.applyResult(payout, 'success', existing.providerRef ?? null);
      return this.toDto(await this.payouts.findOneByOrFail({ id: payoutId }));
    }
    if (existing?.status === 'pending') {
      throw new BadRequestException(
        'This payout is still in flight at the gateway; wait for it to resolve before retrying',
      );
    }
    payout.lastError = null;
    payout.status = 'processing';
    await this.payouts.save(payout);
    await this.process(payout); // advances attemptCount → a fresh reference
    return this.toDto(await this.payouts.findOneByOrFail({ id: payoutId }));
  }

  /**
   * Money already requested and not yet settled or failed.
   *
   * Public and lock-free on purpose: this is the read used to SHOW a tutor what
   * is on its way. The authoritative check still happens under the wallet-row
   * lock in `availableBalance` — this one must never be used to authorise a
   * withdrawal.
   */
  async inFlightMinor(teacherId: string): Promise<number> {
    const row = await this.payouts
      .createQueryBuilder('p')
      .select('COALESCE(SUM(p.amount_minor), 0)', 'sum')
      .where('p.teacher_id = :teacherId', { teacherId })
      .andWhere("p.status IN ('requested', 'processing')")
      .getRawOne<{ sum: string }>();
    return Number(row?.sum ?? 0);
  }

  listForTeacher(teacherId: string): Promise<PayoutDto[]> {
    return this.payouts
      .find({ where: { teacherId }, order: { requestedAt: 'DESC' } })
      .then((rows) => rows.map((p) => this.toDto(p)));
  }

  /**
   * The ops queue: payouts that need a human.
   *
   * Includes `processing` rows that have been in flight for hours as well as
   * `failed` ones — a transfer stuck pending at the gateway is money the teacher
   * has not received, and filtering to `failed` alone made exactly that case
   * invisible to operators.
   */
  async listNeedingAttention(stuckAfterHours = 6): Promise<PayoutDto[]> {
    const cutoff = new Date(Date.now() - stuckAfterHours * 3_600_000);
    const rows = await this.payouts
      .createQueryBuilder('p')
      .where("p.status = 'failed'")
      .orWhere("p.status = 'processing' AND p.requested_at < :cutoff", { cutoff })
      .orderBy('p.requested_at', 'ASC')
      .getMany();
    return rows.map((p) => this.toDto(p));
  }

  /** @deprecated Use listNeedingAttention — kept for the existing admin route. */
  listFailed(): Promise<PayoutDto[]> {
    return this.listNeedingAttention();
  }

  /** Public shape, for the admin queues. */
  toPublicDto(p: Payout): PayoutDto {
    return this.toDto(p);
  }

  private toDto(p: Payout): PayoutDto {
    return {
      id: p.id,
      teacherId: p.teacherId,
      amountMinor: p.amountMinor,
      currency: p.currency,
      channel: p.channel,
      momoNumber: p.momoNumber,
      status: p.status,
      isAuto: p.isAuto,
      attemptCount: p.attemptCount,
      lastError: p.lastError,
      requestedAt: p.requestedAt.toISOString(),
      completedAt: p.completedAt ? p.completedAt.toISOString() : null,
    };
  }
}
