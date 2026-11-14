import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, EntityManager, In, Repository, type SelectQueryBuilder } from 'typeorm';
import type { AdminPayoutDto, PayoutDto, PayoutPreferenceDto } from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import { Payout, PayoutPreference, User } from '../database/entities';
import { NotificationsService } from '../comms/notifications.service';
import { LedgerService } from './ledger.service';
import { PayoutControlService } from './payout-control.service';
import { PAYOUT_PROVIDER, type PayoutProvider, type TransferResult } from './payout-provider';
import { transferFeeMinor } from './paystack-transfer.client';
import { transferFeeReference } from './gateway-fees';
import { TreasuryService } from './treasury.service';
import { RequestPayoutDto } from './dto/request-payout.dto';
import { UpdatePayoutPreferenceDto } from './dto/update-payout-preference.dto';

/**
 * `payouts.provider` for a withdrawal an operator is paying from Sua's own mobile
 * money number. Nothing automatic — the send, the sweep, a retry — ever touches
 * a payout carrying it.
 */
export const MANUAL_PROVIDER = 'manual';

/**
 * A queued `requested` payout is only picked up by the sweep once it is this
 * old, so the sweep cannot race a request that is still on its way through
 * `request()` → `process()`.
 */
export const QUEUE_PICKUP_AFTER_MS = 5 * 60_000;

/**
 * A payout touched by a transfer attempt this recently cannot be claimed for a
 * hand payment when the gateway has no record of it yet: the transfer may still
 * be on its way to Paystack (the call can take up to its timeout, and a timed-out
 * request can still land). Ten minutes is far longer than any of that.
 */
export const CLAIM_QUIET_MS = 10 * 60_000;

const isHandPayment = (p: Pick<Payout, 'provider'>): boolean => p.provider === MANUAL_PROVIDER;

/** `provider IS NULL OR provider <> 'manual'` — a bare `<>` would also drop the NULLs. */
const notHandPayment = new Brackets((q) =>
  q.where('p.provider IS NULL').orWhere('p.provider <> :manual', { manual: MANUAL_PROVIDER }),
);

@Injectable()
export class PayoutService {
  private readonly logger = new Logger('Payouts');

  constructor(
    @InjectRepository(Payout) private readonly payouts: Repository<Payout>,
    @InjectRepository(PayoutPreference)
    private readonly preferences: Repository<PayoutPreference>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly ledger: LedgerService,
    private readonly config: AppConfigService,
    @Inject(PAYOUT_PROVIDER) private readonly provider: PayoutProvider,
    private readonly notifications: NotificationsService,
    private readonly treasury: TreasuryService,
    private readonly control: PayoutControlService,
    private readonly audit: AuditService,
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
   * Run `fn` on the payout's row under a `FOR UPDATE` lock — but only if the row
   * is still what the caller saw (same status, attempt number and provider).
   *
   * This is what makes the automatic path and the hand-payment path safe to run
   * side by side. A sweep reads its rows, then spends seconds talking to the
   * gateway; an operator can claim one of those rows for a hand payment in that
   * window. Every write that follows a gateway answer therefore re-checks under
   * the lock, and does nothing if the row moved on. Returns `fn`'s result, or
   * null when the row changed. `observed` is updated to the row as committed.
   */
  private async whileUnchanged<T>(
    observed: Payout,
    fn: (row: Payout, repo: Repository<Payout>, m: EntityManager) => Promise<T>,
  ): Promise<T | null> {
    let committed: Payout | null = null;
    const out = await this.payouts.manager.transaction(async (m) => {
      const repo = m.getRepository(Payout);
      const row = await repo.findOne({ where: { id: observed.id }, lock: { mode: 'pessimistic_write' } });
      if (
        !row ||
        row.status !== observed.status ||
        row.attemptCount !== observed.attemptCount ||
        (row.provider ?? null) !== (observed.provider ?? null)
      ) {
        return null;
      }
      const result = await fn(row, repo, m);
      committed = row;
      return result;
    });
    if (committed) Object.assign(observed, committed);
    return out;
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
   *
   * THE GATE. This is the only caller of `provider.transfer()`, so it is where
   * "automatic payouts are off" is enforced, and where a payout claimed for a hand
   * payment is refused. Both leave the row exactly as it was: a queued request
   * stays `requested`, a funding hold stays a funding hold.
   *
   * The new attempt is committed under the row lock BEFORE the transfer is sent,
   * and only if the row is still what the caller read — so two callers holding
   * the same row (the timed sweep and a hand-triggered one, say) cannot both send.
   */
  async process(payout: Payout): Promise<void> {
    if (isHandPayment(payout)) return;
    // Cheap check before any gateway call; re-checked under the lock below.
    if (!(await this.control.isAutomatic())) return;
    // Ask the treasury BEFORE touching the row. A platform-funding problem is not
    // this payout's attempt to spend, so it must not consume one. (A network call,
    // so it happens outside the lock.)
    const shortfall = await this.fundingShortfall(payout);
    const attempt = await this.whileUnchanged(payout, async (row, repo, m) => {
      if (!(await this.control.isAutomatic(m))) return false;
      if (shortfall !== null) {
        await this.holdForFunding(row, shortfall, repo);
        return false;
      }
      row.status = 'processing';
      row.attemptCount += 1;
      row.provider = this.provider.name;
      await repo.save(row);
      return true;
    });
    if (!attempt) return;
    try {
      const result = await this.provider.transfer({
        reference: this.referenceFor(payout),
        amountMinor: payout.amountMinor,
        currency: payout.currency,
        momoNumber: payout.momoNumber,
        channel: payout.channel,
      });
      await this.applyResult(payout, result);
    } catch (err) {
      // AMBIGUOUS: the gateway may or may not have created the transfer before
      // this threw. Never treat it as a clean failure — leave it in flight and
      // let reconcileInFlight ask the gateway what actually happened.
      payout.lastError = err instanceof Error ? err.message : 'Transfer error';
      await this.payouts.save(payout);
      this.logger.warn(`payout ${payout.id} attempt ${payout.attemptCount} unresolved: ${payout.lastError}`);
    }
  }

  /**
   * Apply a known gateway outcome to a payout. Idempotent on the ledger reference.
   * Pass `repo`/`manager` to write inside a caller's locked transaction.
   *
   * `outcome.raw` is the gateway's transfer object, wherever this success came
   * from (the send itself, a verify, or a signed webhook) — it is what carries the
   * gateway's fee.
   */
  private async applyResult(
    payout: Payout,
    outcome: Pick<TransferResult, 'status' | 'providerRef'> & { raw?: unknown },
    repo: Repository<Payout> = this.payouts,
    manager?: EntityManager,
  ): Promise<void> {
    const { status } = outcome;
    if (outcome.providerRef) payout.providerRef = outcome.providerRef;
    if (status === 'success') {
      // A replayed webhook or a second verify must not tell the tutor twice.
      const wasPaid = payout.status === 'paid';
      await this.recordPaid(payout, 'Teacher payout', repo, manager);
      // Deliberately runs even when the payout was already paid: a success can be
      // recorded from a response that carried no fee, and a later webhook that
      // does carry one must still be booked. The reference makes a repeat a no-op.
      await this.recordTransferFee(payout, outcome.raw, manager);
      if (!wasPaid) await this.notifyPaid(payout, false);
      return;
    }
    if (status === 'failed') {
      await this.fail(payout, 'Provider reported a failed transfer', repo);
      return;
    }
    await repo.save(payout); // pending — stays 'processing' until reconciled
  }

  /**
   * Book a payout as paid. The tutor's wallet is debited either way; what is
   * credited depends on where the money came from:
   *
   *  - `momo_clearing` — it left the gateway balance (an automatic transfer);
   *  - `platform_revenue` — it was sent by hand from Sua's own mobile money
   *    number. The tutor's money is still sitting at the gateway, and since Sua
   *    has now paid the tutor from its own pocket, that money is Sua's (a
   *    decision, 2026-11-14). Booking it as leaving the gateway — as this did
   *    until then — left the gateway holding more than the books expected until
   *    someone moved money across, which buried every real gap in the drift.
   *
   * The `payout:<id>` reference is the same for both, so a payout can be posted
   * only once whichever way it is paid.
   */
  private async recordPaid(
    payout: Payout,
    description: string,
    repo: Repository<Payout>,
    manager?: EntityManager,
    paidFrom: 'momo_clearing' | 'platform_revenue' = 'momo_clearing',
  ): Promise<void> {
    if (payout.status !== 'paid') {
      await this.ledger.post(
        `payout:${payout.id}`,
        [
          { account: { type: 'teacher_wallet', ownerId: payout.teacherId }, amountMinor: -payout.amountMinor },
          { account: { type: paidFrom }, amountMinor: payout.amountMinor },
        ],
        { description, currency: payout.currency, manager },
      );
    }
    payout.status = 'paid';
    payout.completedAt = new Date();
    payout.lastError = null;
    await repo.save(payout);
  }

  /**
   * Book the gateway's fee on a transfer as a real expense:
   * `platform_revenue −fee / momo_clearing +fee`, the same shape as the fee on a
   * charge (`PaymentsService.postGatewayFee`).
   *
   * WHY. The gateway takes this from Sua's balance on top of the amount sent, and
   * the ledger only recorded the amount — so every payout left the books
   * expecting one fee more than the gateway holds, and the treasury drift would
   * have grown with volume until a real shortfall could no longer stand out.
   *
   * ONE REFERENCE PER PAYOUT, not per attempt: only one attempt can ever succeed,
   * and keying it by payout is what makes a replayed webhook, a second verify or a
   * late webhook carrying the fee all land on the same row.
   *
   * Only the GATEWAY's path calls this. A hand payment left the company MoMo
   * number, not the gateway, so there is no gateway fee to book.
   */
  private async recordTransferFee(payout: Payout, raw: unknown, manager?: EntityManager): Promise<void> {
    const fee = transferFeeMinor(raw, payout.amountMinor);
    if (fee === null) {
      this.logger.warn(
        `no usable transfer fee on payout ${payout.id} — the gateway balance will read low by the real fee`,
      );
      return;
    }
    if (fee === 0) return;
    await this.ledger.post(
      transferFeeReference(payout.id),
      [
        { account: { type: 'platform_revenue' }, amountMinor: -fee },
        { account: { type: 'momo_clearing' }, amountMinor: fee },
      ],
      { description: `${this.provider.name} transfer fee`, currency: payout.currency, manager },
    );
  }

  private notifyPaid(payout: Payout, byHand: boolean): Promise<unknown> {
    return this.notifications.record({
      userId: payout.teacherId,
      template: 'payout_paid',
      payload: { payoutId: payout.id, amountMinor: payout.amountMinor, currency: payout.currency, byHand },
    });
  }

  private async fail(payout: Payout, message: string, repo: Repository<Payout> = this.payouts): Promise<void> {
    // Keep whatever the gateway actually said. This used to overwrite it, so the
    // one line explaining WHY a payout died was destroyed at the moment it
    // reached the manual queue — the moment a human finally looks at it.
    payout.lastError =
      payout.lastError && payout.lastError !== message
        ? `${message} (last gateway error: ${payout.lastError})`
        : message;
    payout.status =
      payout.attemptCount >= this.config.env.PAYOUT_MAX_ATTEMPTS ? 'failed' : 'processing';
    await repo.save(payout);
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
    // Read once per sweep. Turning payouts off mid-sweep is still honoured: every
    // re-send goes through `process()`, which checks again under the row lock.
    const automatic = await this.control.isAutomatic();
    const inFlight = await this.payouts
      .createQueryBuilder('p')
      .where("p.status = 'processing'")
      .andWhere(notHandPayment)
      .getMany();
    let resolved = 0;
    for (const p of inFlight) {
      try {
        // attemptCount 0 means nothing was ever sent under any reference — the
        // shape a funding hold leaves. Asking the gateway about a transfer that
        // cannot exist is a wasted call on every sweep, for every held payout.
        const result = p.attemptCount === 0 ? null : await this.provider.verifyTransfer(this.referenceFor(p));
        if (result?.status === 'pending') continue; // still moving — wait, never re-send
        if (result?.status === 'success') {
          // Money that already moved is recorded whether or not payouts are on.
          await this.whileUnchanged(p, (row, repo, m) =>
            this.applyResult(row, result, repo, m),
          );
          resolved++;
          continue;
        }
        // Failed, or never seen by the gateway: everything from here decides to
        // send again (or gives up at the attempt cap). That is exactly what
        // "automatic payouts off" stops, so the row is left as it is — and not
        // re-failed every hour, which would also nest `lastError` one level
        // deeper on every sweep.
        if (!automatic) continue;
        if (!result) {
          // The gateway never saw this reference, so no money is in motion and a
          // fresh attempt cannot duplicate one.
          if (p.attemptCount >= this.config.env.PAYOUT_MAX_ATTEMPTS) {
            await this.whileUnchanged(p, (row, repo) => this.fail(row, 'Transfer never reached the gateway', repo));
          } else {
            await this.process(p);
          }
          resolved++;
          continue;
        }
        // A confirmed failure frees the payout for a new attempt under a new
        // reference; `fail` keeps it `processing` until the attempt cap.
        await this.whileUnchanged(p, (row, repo) => {
          if (result.providerRef) row.providerRef = result.providerRef;
          return this.fail(row, 'Provider reported a failed transfer', repo);
        });
        if (p.status === 'processing') await this.process(p);
        resolved++;
      } catch (err) {
        this.logger.warn(
          `could not verify payout ${p.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (automatic) resolved += await this.sendQueued();
    return resolved;
  }

  /**
   * Send withdrawals that are still `requested` — the ones queued while automatic
   * payouts were off, and any left behind by a request that crashed between
   * creating its row and sending it (nothing used to pick those up at all).
   *
   * Only rows older than `QUEUE_PICKUP_AFTER_MS`, so this can never race a
   * request that is still on its way through `request()`.
   */
  private async sendQueued(): Promise<number> {
    const queued = await this.payouts
      .createQueryBuilder('p')
      .where("p.status = 'requested'")
      .andWhere(notHandPayment)
      .andWhere('p.requested_at < :cutoff', { cutoff: new Date(Date.now() - QUEUE_PICKUP_AFTER_MS) })
      .orderBy('p.requested_at', 'ASC')
      .getMany();
    let sent = 0;
    for (const q of queued) {
      try {
        await this.process(q);
        if (q.status !== 'requested') sent++;
      } catch (err) {
        this.logger.warn(`could not send queued payout ${q.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return sent;
  }

  /** @deprecated Name kept for the scheduler; reconciles rather than re-sending. */
  retryDue(): Promise<number> {
    return this.reconcileInFlight();
  }

  /**
   * Apply a Paystack `transfer.*` webhook. The cheap path — without it a pending
   * MoMo transfer is only resolved by the hourly verify sweep.
   *
   * `data` is the webhook's transfer object (signature-checked by the caller); it
   * is what carries the gateway's fee on a success.
   */
  async applyTransferWebhook(
    event: string,
    reference: string,
    providerRef?: string,
    data?: Record<string, unknown>,
  ): Promise<void> {
    const payoutId = /^payout:([0-9a-f-]{36}):/i.exec(reference)?.[1];
    if (!payoutId) return; // not one of ours
    const payout = await this.payouts.findOne({ where: { id: payoutId } });
    if (!payout) {
      this.logger.warn(`transfer webhook for unknown payout ${payoutId}`);
      return;
    }
    if (isHandPayment(payout) && event !== 'transfer.success') {
      // An operator owns this payout now: a late failure or reversal of an earlier
      // gateway attempt says nothing about the money they are sending by hand.
      this.logger.warn(`ignored ${event} for payout ${payout.id}: it is being paid by hand`);
      return;
    }
    if (event === 'transfer.success') {
      if (isHandPayment(payout)) {
        // Should be impossible — the claim checked the gateway first. Record it
        // (the money really left), and say so loudly so nobody also sends it by hand.
        this.logger.error(
          `alert.payout_double_risk payout ${payout.id} went through the gateway while claimed for a hand payment`,
        );
      }
      await this.applyResult(payout, { status: 'success', providerRef, raw: data });
      return;
    }
    if (event === 'transfer.failed') {
      await this.applyResult(payout, { status: 'failed', providerRef });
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
  private async holdForFunding(
    payout: Payout,
    shortfallMinor: number,
    repo: Repository<Payout> = this.payouts,
  ): Promise<void> {
    const alreadyHeld = payout.status === 'processing' && payout.attemptCount === 0;
    payout.status = 'processing';
    payout.provider = this.provider.name;
    payout.lastError = `Waiting for platform funding — the ${this.provider.name} balance is short by ${shortfallMinor}`;
    await repo.save(payout);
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
    return this.payouts
      .createQueryBuilder('p')
      .where("p.status = 'processing'")
      .andWhere('p.attempt_count = 0')
      .andWhere(notHandPayment)
      .getMany();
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
    if (payout.status === 'cancelled') {
      throw new ConflictException('This payout was cancelled');
    }
    if (isHandPayment(payout)) {
      throw new ConflictException('This payout is being paid by hand — record it, or give it back first');
    }
    const existing = await this.provider.verifyTransfer(this.referenceFor(payout));
    if (existing?.status === 'success') {
      // It actually went through — record it rather than sending again.
      await this.applyResult(payout, existing);
      return this.toDto(await this.payouts.findOneByOrFail({ id: payoutId }));
    }
    if (existing?.status === 'pending') {
      throw new BadRequestException(
        'This payout is still in flight at the gateway; wait for it to resolve before retrying',
      );
    }
    if (!(await this.control.isAutomatic())) {
      throw new ConflictException(
        'Automatic payouts are switched off — pay this one by hand, or switch them back on first',
      );
    }
    const reset = await this.whileUnchanged(payout, async (row, repo, m) => {
      // A failed payout stopped reserving the tutor's balance, so they may have
      // withdrawn that money again since. Putting it back in flight must not
      // reserve more than they have.
      if (row.status === 'failed') await this.assertBalanceCovers(row, m);
      row.lastError = null;
      row.status = 'processing';
      await repo.save(row);
      return true;
    });
    if (!reset) throw new ConflictException('This payout changed while you were looking at it — reload and try again');
    await this.process(payout); // advances attemptCount → a fresh reference
    return this.toDto(await this.payouts.findOneByOrFail({ id: payoutId }));
  }

  /**
   * Refuse to put a `failed` payout back in flight when the tutor's balance no
   * longer covers it. A failed payout is not reserved (`availableBalance` counts
   * only `requested`/`processing`), so the tutor is free to withdraw that money
   * again — and reviving the old one too would pay it twice.
   */
  private async assertBalanceCovers(payout: Payout, m: EntityManager): Promise<void> {
    const available = await this.availableBalance(payout.teacherId, m);
    if (payout.amountMinor > available) {
      throw new ConflictException(
        "The tutor's balance no longer covers this payout — they may have withdrawn the money again since it failed",
      );
    }
  }

  // --- paying by hand -------------------------------------------------------
  //
  // An operator investigates a withdrawal, sends the money from Sua's own mobile
  // money number, and records it here. The danger is paying twice — the gateway
  // sending while the operator also sends — so a hand payment is CLAIMED before
  // any money moves, and a claimed payout is invisible to everything automatic.

  /**
   * Make sure no gateway transfer for this payout is live, or could still land,
   * before an operator takes it over. Throws with what to do instead.
   */
  private async assertNothingAtGateway(payout: Payout): Promise<void> {
    if (payout.attemptCount === 0) return; // nothing was ever sent under any reference
    let existing: Awaited<ReturnType<PayoutProvider['verifyTransfer']>>;
    try {
      existing = await this.provider.verifyTransfer(this.referenceFor(payout));
    } catch {
      throw new ConflictException(
        "Could not reach the payment gateway to confirm nothing is on its way — don't send money yet; try again shortly",
      );
    }
    if (existing?.status === 'success') {
      await this.whileUnchanged(payout, (row, repo, m) =>
        this.applyResult(row, { status: 'success', providerRef: existing?.providerRef, raw: existing?.raw }, repo, m),
      );
      throw new ConflictException(
        'This payout already went through the payment gateway and is now recorded as paid — do not send money by hand',
      );
    }
    if (existing?.status === 'pending') {
      throw new ConflictException('The payment gateway is still sending this payout — wait for it to finish');
    }
    if (!existing && Date.now() - payout.updatedAt.getTime() < CLAIM_QUIET_MS) {
      throw new ConflictException(
        'A transfer was attempted in the last few minutes and the gateway cannot see it yet — wait about ten minutes, then try again',
      );
    }
  }

  private async load(payoutId: string): Promise<Payout> {
    const payout = await this.payouts.findOne({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Payout not found');
    return payout;
  }

  private conflictUnless(payout: Payout, allowed: Payout['status'][]): void {
    if (allowed.includes(payout.status)) return;
    if (payout.status === 'paid') throw new ConflictException('This payout is already recorded as paid');
    if (payout.status === 'cancelled') throw new ConflictException('This payout was cancelled');
    throw new ConflictException(`This payout can't be changed while it is ${payout.status}`);
  }

  /** Step 1 — take a payout out of automatic sending so it can be paid by hand. */
  async claimForHandPayment(payoutId: string, actorId: string): Promise<AdminPayoutDto> {
    const payout = await this.load(payoutId);
    if (isHandPayment(payout) && payout.status === 'processing') return this.toAdminDto(payout); // already claimed
    this.conflictUnless(payout, ['requested', 'processing', 'failed']);
    await this.assertNothingAtGateway(payout);
    const claimed = await this.whileUnchanged(payout, async (row, repo, m) => {
      if (row.status === 'failed') await this.assertBalanceCovers(row, m);
      row.status = 'processing';
      row.provider = MANUAL_PROVIDER;
      // Tutors can read `lastError`, so it says what is happening, not who.
      row.lastError = 'Being paid by hand by Sua';
      await repo.save(row);
      return true;
    });
    if (!claimed) throw new ConflictException('This payout changed while you were looking at it — reload and try again');
    await this.audit.record({
      actorId,
      action: 'payout.hand_claimed',
      entityType: 'payout',
      entityId: payout.id,
      changes: { amountMinor: payout.amountMinor, momoNumber: payout.momoNumber, attemptCount: payout.attemptCount },
    });
    return this.toAdminDto(payout);
  }

  /**
   * Step 3 — record the money an operator sent by hand from Sua's own mobile
   * money number. Booked as Sua's own money (see `recordPaid`); moving the cash
   * back from the gateway afterwards is recorded as a treasury movement.
   */
  async markPaidByHand(
    payoutId: string,
    actorId: string,
    providerRef: string,
    note?: string,
  ): Promise<AdminPayoutDto> {
    const payout = await this.load(payoutId);
    if (payout.status === 'paid') throw new ConflictException('This payout is already recorded as paid');
    if (!isHandPayment(payout) || payout.status !== 'processing') {
      throw new ConflictException('Choose "Pay by hand" first, so nothing automatic can send it while you do');
    }
    const ref = providerRef.trim();
    const done = await this.whileUnchanged(payout, async (row, repo, m) => {
      row.providerRef = ref;
      // Sent from Sua's own number: the matching money at the gateway is now Sua's.
      await this.recordPaid(row, `Teacher payout sent by hand (${ref})`, repo, m, 'platform_revenue');
      return true;
    });
    if (!done) throw new ConflictException('This payout changed while you were looking at it — reload and try again');
    await this.notifyPaid(payout, true);
    await this.audit.record({
      actorId,
      action: 'payout.hand_paid',
      entityType: 'payout',
      entityId: payout.id,
      changes: { amountMinor: payout.amountMinor, providerRef: ref, note: note?.trim() || null },
    });
    return this.toAdminDto(payout);
  }

  /** Undo a claim nobody acted on: hand the payout back to automatic sending. */
  async releaseHandPayment(payoutId: string, actorId: string): Promise<AdminPayoutDto> {
    const payout = await this.load(payoutId);
    if (!isHandPayment(payout) || payout.status !== 'processing') {
      throw new ConflictException('This payout is not waiting to be paid by hand');
    }
    const released = await this.whileUnchanged(payout, async (row, repo) => {
      // Never sent: back in the queue as a plain request. Sent before: back in
      // flight, where the sweep asks the gateway about its last attempt first.
      row.status = row.attemptCount === 0 ? 'requested' : 'processing';
      row.provider = row.attemptCount === 0 ? null : this.provider.name;
      row.lastError = null;
      await repo.save(row);
      return true;
    });
    if (!released) throw new ConflictException('This payout changed while you were looking at it — reload and try again');
    await this.audit.record({ actorId, action: 'payout.hand_released', entityType: 'payout', entityId: payout.id });
    return this.toAdminDto(payout);
  }

  /**
   * The other outcome of an investigation: do not pay. The money stops being set
   * aside, so it is back in the tutor's available balance. The reason is internal
   * (it may be about fraud) and never reaches the tutor.
   */
  async cancel(payoutId: string, actorId: string, reason: string): Promise<AdminPayoutDto> {
    const payout = await this.load(payoutId);
    this.conflictUnless(payout, ['requested', 'processing', 'failed']);
    if (!isHandPayment(payout)) await this.assertNothingAtGateway(payout);
    const cancelled = await this.whileUnchanged(payout, async (row, repo) => {
      row.status = 'cancelled';
      row.completedAt = new Date();
      row.lastError = 'Cancelled by Sua';
      await repo.save(row);
      return true;
    });
    if (!cancelled) throw new ConflictException('This payout changed while you were looking at it — reload and try again');
    await this.notifications.record({
      userId: payout.teacherId,
      template: 'payout_cancelled',
      payload: { payoutId: payout.id, amountMinor: payout.amountMinor, currency: payout.currency },
    });
    await this.audit.record({
      actorId,
      action: 'payout.cancelled',
      entityType: 'payout',
      entityId: payout.id,
      changes: { amountMinor: payout.amountMinor, reason: reason.trim() },
    });
    return this.toAdminDto(payout);
  }

  /**
   * What an operator has to act on by hand: requests queued while automatic
   * payouts are off, and payouts claimed for a hand payment. Oldest first.
   */
  async listAwaitingReview(): Promise<AdminPayoutDto[]> {
    const rows = await this.awaitingReviewQuery().orderBy('p.requested_at', 'ASC').getMany();
    return this.toAdminDtos(rows);
  }

  countAwaitingReview(): Promise<number> {
    return this.awaitingReviewQuery().getCount();
  }

  private awaitingReviewQuery(): SelectQueryBuilder<Payout> {
    return this.payouts
      .createQueryBuilder('p')
      .where("p.status = 'requested'")
      .orWhere("(p.status = 'processing' AND p.provider = :manual)", { manual: MANUAL_PROVIDER });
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
  async listNeedingAttention(stuckAfterHours = 6): Promise<AdminPayoutDto[]> {
    const cutoff = new Date(Date.now() - stuckAfterHours * 3_600_000);
    // Payouts being paid by hand are listed with the queue an operator works
    // (`listAwaitingReview`), not here as well.
    const rows = await this.payouts
      .createQueryBuilder('p')
      .where("p.status = 'failed'")
      .orWhere(
        new Brackets((q) =>
          q.where("p.status = 'processing' AND p.requested_at < :cutoff", { cutoff }).andWhere(notHandPayment),
        ),
      )
      .orderBy('p.requested_at', 'ASC')
      .getMany();
    return this.toAdminDtos(rows);
  }

  /** @deprecated Use listNeedingAttention — kept for the existing admin route. */
  listFailed(): Promise<AdminPayoutDto[]> {
    return this.listNeedingAttention();
  }

  /** Public shape, for the admin queues. */
  toPublicDto(p: Payout): PayoutDto {
    return this.toDto(p);
  }

  /** Admin shapes, with the tutor named — one batched lookup, never one per row. */
  async toAdminDtos(rows: Payout[]): Promise<AdminPayoutDto[]> {
    const ids = [...new Set(rows.map((r) => r.teacherId))];
    const users = ids.length ? await this.users.find({ where: { id: In(ids) }, select: ['id', 'fullName'] }) : [];
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map((p) => ({ ...this.toDto(p), teacherName: names.get(p.teacherId) ?? null }));
  }

  private async toAdminDto(p: Payout): Promise<AdminPayoutDto> {
    return (await this.toAdminDtos([p]))[0];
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
      paidByHand: isHandPayment(p),
      providerRef: p.providerRef,
    };
  }
}
