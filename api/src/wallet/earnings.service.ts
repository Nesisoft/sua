import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, In, LessThan, MoreThanOrEqual, Repository } from 'typeorm';
import { splitCommission, type SessionStatus, type TeacherEarningsDto } from '@sua/shared';
import { Contract, EscrowHold, Session } from '../database/entities';
import { LedgerService } from './ledger.service';

/** Delivered-but-not-yet-settled — the teacher has earned this, awaiting release. */
const IN_FLIGHT: SessionStatus[] = ['closed', 'logged', 'verified'];
/** Scheduled ahead — projected, not yet delivered. */
const UPCOMING: SessionStatus[] = ['scheduled', 'reminded', 'teacher_arrived', 'open'];
/** Everything a session can still earn from (excludes settled + non-earning terminals). */
const UNSETTLED: SessionStatus[] = [...IN_FLIGHT, ...UPCOMING];

/**
 * Read-only teacher earnings pipeline: settled/withdrawable money (the ledger
 * balance) plus what's still coming (in-flight, upcoming, this-month projection,
 * escrow-secured). Net is computed with each contract's commission — the same
 * `splitCommission` the settlement engine uses — so the figures match what will
 * actually land in the wallet. No ledger writes.
 */
@Injectable()
export class EarningsService {
  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(EscrowHold) private readonly holds: Repository<EscrowHold>,
    private readonly ledger: LedgerService,
  ) {}

  async getEarnings(teacherId: string, currency = 'GHS'): Promise<TeacherEarningsDto> {
    const availableMinor = await this.ledger.balanceOf('teacher_wallet', teacherId, currency);

    // Two bounded queries: the whole un-settled pipeline, and this month's earning
    // sessions (which additionally includes already-settled ones for the projection).
    const bounds = this.monthBounds();
    const [pipeline, thisMonth] = await Promise.all([
      this.sessions.find({ where: { teacherId, status: In(UNSETTLED) } }),
      this.sessions.find({
        where: {
          teacherId,
          status: In([...UNSETTLED, 'settled' as SessionStatus]),
          scheduledStart: And(MoreThanOrEqual(bounds.start), LessThan(bounds.end)),
        },
      }),
    ]);

    // Batch each involved contract's commission (no N+1). Net of an un-settled
    // session = splitCommission(gross); a settled session already carries its net.
    const contractIds = [...new Set([...pipeline, ...thisMonth].map((s) => s.contractId))];
    const contracts = contractIds.length
      ? await this.contracts.find({ where: { id: In(contractIds) } })
      : [];
    const bpsByContract = new Map(contracts.map((c) => [c.id, c.commissionBps]));
    const netOf = (s: Session): number => {
      if (s.status === 'settled') return s.netToTeacherMinor;
      const bps = bpsByContract.get(s.contractId);
      return bps == null ? 0 : splitCommission(s.amountMinor, bps).netMinor;
    };

    let inFlightMinor = 0;
    let upcomingMinor = 0;
    for (const s of pipeline) {
      if (IN_FLIGHT.includes(s.status)) inFlightMinor += netOf(s);
      else upcomingMinor += netOf(s);
    }
    const thisMonthProjectedMinor = thisMonth.reduce((sum, s) => sum + netOf(s), 0);

    // Escrow already funded + unreleased backs the un-settled pipeline; the teacher's
    // net share of that is "secured". Cap at the pipeline it covers so parent
    // over-funding never inflates the figure (funded-vs-projected stays honest).
    const pipelineContractIds = [...new Set(pipeline.map((s) => s.contractId))];
    let rawSecured = 0;
    if (pipelineContractIds.length) {
      const holds = await this.holds.find({ where: { contractId: In(pipelineContractIds) } });
      const remainingByContract = new Map<string, number>();
      for (const h of holds) {
        const remaining = Math.max(0, h.amountMinor - h.releasedMinor - h.refundedMinor);
        remainingByContract.set(h.contractId, (remainingByContract.get(h.contractId) ?? 0) + remaining);
      }
      for (const [cid, remaining] of remainingByContract) {
        const bps = bpsByContract.get(cid);
        if (bps != null && remaining > 0) rawSecured += splitCommission(remaining, bps).netMinor;
      }
    }
    const escrowSecuredMinor = Math.min(rawSecured, inFlightMinor + upcomingMinor);

    return {
      currency,
      availableMinor,
      inFlightMinor,
      upcomingMinor,
      thisMonthProjectedMinor,
      escrowSecuredMinor,
    };
  }

  /** [first-of-this-month, first-of-next-month) in UTC. */
  private monthBounds(now = new Date()): { start: Date; end: Date } {
    const y = now.getUTCFullYear();
    const m = now.getUTCMonth();
    return { start: new Date(Date.UTC(y, m, 1)), end: new Date(Date.UTC(y, m + 1, 1)) };
  }
}
