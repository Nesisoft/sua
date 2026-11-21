import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Not, Repository } from 'typeorm';
import { NotificationsService } from '../comms/notifications.service';
import { Contract } from '../database/entities';
import { SettlementService } from '../wallet/settlement.service';

/** Result of one contract-lifecycle advance sweep. */
export interface ContractAdvanceReport {
  toTrial: number;
  toActive: number;
  toCompleted: number;
}

/**
 * Time-driven contract lifecycle (architecture §5.2).
 *
 * Since arrangements became rolling monthly (decision 2026-11) a confirmed
 * contract starts `active` with no trial and no end date, and carries on until
 * someone stops it. The steps below still serve contracts confirmed under the
 * old term model, and the end of any arrangement someone chose to stop:
 *  - `pending` → `trial`: self-heal of a confirmed contract that never entered
 *    its trial (left untouched if it was never confirmed);
 *  - `trial` → `active` once its `trial_ends_on` passes, or straight away if it
 *    has none;
 *  - `trial`/`active` → `completed` once its `end_date` passes — and the money is
 *    settled as it ends: everything not owed for lessons already taught goes
 *    back to the family. A bare status update used to leave it in escrow with
 *    nobody's name on it.
 */
@Injectable()
export class ContractLifecycleService {
  private readonly logger = new Logger('ContractLifecycle');

  constructor(
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    private readonly settlement: SettlementService,
    private readonly notifications: NotificationsService,
  ) {}

  async advanceDue(now: Date = new Date()): Promise<ContractAdvanceReport> {
    const today = now.toISOString().slice(0, 10);

    const toTrial =
      (
        await this.contracts.update(
          { status: 'pending', confirmedBy: Not(IsNull()) },
          { status: 'trial' },
        )
      ).affected ?? 0;

    const toActive =
      (
        await this.contracts.update(
          [
            { status: 'trial', confirmedBy: Not(IsNull()), trialEndsOn: LessThan(today) },
            { status: 'trial', confirmedBy: Not(IsNull()), trialEndsOn: IsNull() },
          ],
          { status: 'active' },
        )
      ).affected ?? 0;

    // One at a time, each in its own transaction (inside the settlement): one
    // contract that fails must not stop the others ending.
    const ending = await this.contracts.find({
      where: { status: In(['trial', 'active']), endDate: LessThan(today) },
    });
    let toCompleted = 0;
    for (const contract of ending) {
      try {
        const result = await this.settlement.settleContractCancellation(contract, {
          cancelledBy: null,
          penaltyMinor: 0,
          reason: 'Reached its end date',
          endAs: 'completed',
        });
        toCompleted++;
        const payload = { contractId: contract.id, refundedMinor: result.refundedMinor, currency: contract.currency };
        await this.notifications.recordMany([
          { userId: contract.parentId, template: 'contract_ended', payload: { ...payload, audience: 'parent' } },
          { userId: contract.teacherId, template: 'contract_ended', payload: { ...payload, audience: 'teacher' } },
        ]);
      } catch (err) {
        this.logger.warn(
          `could not end contract ${contract.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (toTrial || toActive || toCompleted) {
      this.logger.log(
        `advanced ${toTrial} pending→trial, ${toActive} trial→active, ${toCompleted} → completed`,
      );
    }
    return { toTrial, toActive, toCompleted };
  }
}
