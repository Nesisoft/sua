import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThan, Not, Repository } from 'typeorm';
import { Contract } from '../database/entities';

/** Result of one contract-lifecycle advance sweep. */
export interface ContractAdvanceReport {
  toTrial: number;
  toActive: number;
  toCompleted: number;
}

/**
 * Time-driven contract lifecycle (architecture §5.2): a confirmed contract enters
 * `trial` at match confirmation, becomes `active` once its `trial_ends_on` passes,
 * and `completed` once its `end_date` passes. Run by the scheduler (daily) and the
 * admin trigger. Bulk, idempotent, and independent of the session/money sweeps.
 */
@Injectable()
export class ContractLifecycleService {
  private readonly logger = new Logger('ContractLifecycle');

  constructor(@InjectRepository(Contract) private readonly contracts: Repository<Contract>) {}

  async advanceDue(now: Date = new Date()): Promise<ContractAdvanceReport> {
    const today = now.toISOString().slice(0, 10);

    // pending → trial: self-heal a *confirmed* contract that never entered its
    // trial window (e.g. confirmed before confirm() set 'trial' directly). An
    // unconfirmed `pending` scaffold (confirmed_by IS NULL) is a pre-match
    // booking artefact and is deliberately left untouched.
    const toTrial =
      (
        await this.contracts.update(
          { status: 'pending', confirmedBy: Not(IsNull()) },
          { status: 'trial' },
        )
      ).affected ?? 0;

    // trial → active once the trial window has elapsed.
    const toActive =
      (
        await this.contracts.update(
          { status: 'trial', confirmedBy: Not(IsNull()), trialEndsOn: LessThan(today) },
          { status: 'active' },
        )
      ).affected ?? 0;

    // active → completed once the contract term has ended.
    const toCompleted =
      (
        await this.contracts.update(
          { status: 'active', endDate: LessThan(today) },
          { status: 'completed' },
        )
      ).affected ?? 0;

    if (toTrial || toActive || toCompleted) {
      this.logger.log(
        `advanced ${toTrial} pending→trial, ${toActive} trial→active, ${toCompleted} active→completed`,
      );
    }
    return { toTrial, toActive, toCompleted };
  }
}
