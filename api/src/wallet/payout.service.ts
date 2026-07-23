import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import type { PayoutDto, PayoutPreferenceDto } from '@sua/shared';
import { AppConfigService } from '../config/app-config.service';
import { Payout, PayoutPreference } from '../database/entities';
import { LedgerService } from './ledger.service';
import { PAYOUT_PROVIDER, type PayoutProvider } from './payout-provider';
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

  /** Attempt a payout once; settle the ledger on success, else retry/fallback. */
  async process(payout: Payout): Promise<void> {
    payout.status = 'processing';
    payout.attemptCount += 1;
    payout.provider = this.provider.name;
    await this.payouts.save(payout);
    try {
      const result = await this.provider.transfer({
        reference: `payout:${payout.id}:${payout.attemptCount}`,
        amountMinor: payout.amountMinor,
        currency: payout.currency,
        momoNumber: payout.momoNumber,
        channel: payout.channel,
      });
      if (result.status === 'success') {
        await this.ledger.post(
          `payout:${payout.id}`,
          [
            { account: { type: 'teacher_wallet', ownerId: payout.teacherId }, amountMinor: -payout.amountMinor },
            { account: { type: 'momo_clearing' }, amountMinor: payout.amountMinor },
          ],
          { description: 'Teacher payout', currency: payout.currency },
        );
        payout.status = 'paid';
        payout.completedAt = new Date();
        payout.providerRef = result.providerRef ?? null;
        await this.payouts.save(payout);
      } else if (result.status === 'pending') {
        payout.providerRef = result.providerRef ?? null;
        await this.payouts.save(payout); // stays 'processing' until reconciled
      } else {
        await this.fail(payout, 'Provider reported a failed transfer');
      }
    } catch (err) {
      await this.fail(payout, err instanceof Error ? err.message : 'Transfer error');
    }
  }

  private async fail(payout: Payout, message: string): Promise<void> {
    payout.lastError = message;
    payout.status =
      payout.attemptCount >= this.config.env.PAYOUT_MAX_ATTEMPTS ? 'failed' : 'processing';
    await this.payouts.save(payout);
    if (payout.status === 'failed') {
      this.logger.warn(`payout ${payout.id} moved to the manual fallback queue: ${message}`);
    }
  }

  /** Re-attempt all in-flight ('processing') payouts (BullMQ retry job). */
  async retryDue(): Promise<number> {
    const due = await this.payouts.find({ where: { status: 'processing' } });
    for (const p of due) {
      await this.process(p);
    }
    return due.length;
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

  /** Manual fallback re-trigger (admin): fresh attempts on a stuck/failed payout. */
  async adminRetry(payoutId: string): Promise<PayoutDto> {
    const payout = await this.payouts.findOne({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Payout not found');
    if (payout.status === 'paid') {
      throw new BadRequestException('Payout already paid');
    }
    payout.attemptCount = 0;
    payout.lastError = null;
    await this.payouts.save(payout);
    await this.process(payout);
    return this.toDto(await this.payouts.findOneByOrFail({ id: payoutId }));
  }

  listForTeacher(teacherId: string): Promise<PayoutDto[]> {
    return this.payouts
      .find({ where: { teacherId }, order: { requestedAt: 'DESC' } })
      .then((rows) => rows.map((p) => this.toDto(p)));
  }

  listFailed(): Promise<PayoutDto[]> {
    return this.payouts
      .find({ where: { status: 'failed' }, order: { requestedAt: 'ASC' } })
      .then((rows) => rows.map((p) => this.toDto(p)));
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
