import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Not, IsNull, Repository } from 'typeorm';
import type { ProgressSummaryContent, ProgressSummaryDto } from '@sua/shared';
import { Contract, ProgressSummary, Session, SessionLog } from '../database/entities';
import { toProgressSummaryDto } from './comms-view';
import { NotificationsService } from './notifications.service';

interface MonthPeriod {
  start: Date;
  endExclusive: Date;
  periodStart: string; // YYYY-MM-DD (first day)
  periodEnd: string; // YYYY-MM-DD (last day)
}

/**
 * Monthly progress summaries (Phase 6) — a headline differentiator over informal
 * tutoring. Rolls each ward's delivered (verified) sessions and their logs for a
 * calendar month into a `progress_summaries` row. Idempotent per
 * (contract, ward, month); regenerating updates the existing row.
 */
@Injectable()
export class ProgressSummaryService {
  private readonly logger = new Logger('ProgressSummary');

  constructor(
    @InjectRepository(ProgressSummary) private readonly summaries: Repository<ProgressSummary>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(SessionLog) private readonly logs: Repository<SessionLog>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    private readonly notifications: NotificationsService,
  ) {}

  /** Generate summaries for the calendar month that has just ended relative to `now`. */
  generateDue(now = new Date()): Promise<number> {
    return this.generateForPeriod(previousMonth(now));
  }

  /**
   * Roll up all delivered sessions in `period` into one summary per
   * (contract, ward). Returns the number of summaries written.
   */
  async generateForPeriod(period: MonthPeriod): Promise<number> {
    const delivered = await this.sessions.find({
      where: {
        scheduledStart: Between(period.start, period.endExclusive),
        verifiedAt: Not(IsNull()),
      },
    });
    // Group by contract + ward.
    const groups = new Map<string, Session[]>();
    for (const s of delivered) {
      const key = `${s.contractId}:${s.wardId}`;
      const bucket = groups.get(key);
      if (bucket) {
        bucket.push(s);
      } else {
        groups.set(key, [s]);
      }
    }

    let written = 0;
    for (const [, group] of groups) {
      await this.upsertSummary(group, period);
      written += 1;
    }
    this.logger.log(`generated ${written} progress summaries for ${period.periodStart}`);
    return written;
  }

  async listForParent(userId: string): Promise<ProgressSummaryDto[]> {
    const contracts = await this.contracts.find({ where: { parentId: userId } });
    if (contracts.length === 0) {
      return [];
    }
    const rows = await this.summaries.find({
      where: { contractId: In(contracts.map((c) => c.id)) },
      order: { periodStart: 'DESC' },
    });
    return rows.map(toProgressSummaryDto);
  }

  async listForContract(userId: string, role: string, contractId: string): Promise<ProgressSummaryDto[]> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) {
      throw new NotFoundException('Contract not found');
    }
    const isAdmin = role === 'admin' || role === 'super_admin';
    if (!isAdmin && contract.parentId !== userId && contract.teacherId !== userId) {
      throw new ForbiddenException('Not a party to this contract');
    }
    const rows = await this.summaries.find({
      where: { contractId },
      order: { periodStart: 'DESC' },
    });
    return rows.map(toProgressSummaryDto);
  }

  // --- internals ---

  private async upsertSummary(group: Session[], period: MonthPeriod): Promise<void> {
    const { contractId, wardId } = group[0];
    const logs = await this.logs.find({
      where: { sessionId: In(group.map((s) => s.id)) },
    });
    const engagements = logs.map((l) => l.engagement).filter((e): e is number => e != null);
    const avgEngagement = engagements.length
      ? Math.round((engagements.reduce((a, b) => a + b, 0) / engagements.length) * 100) / 100
      : null;
    const topics = dedupe(logs.map((l) => l.topicsCovered).filter(Boolean));
    const homework = dedupe(logs.map((l) => l.homework ?? '').filter(Boolean));
    const summary: ProgressSummaryContent = {
      topics,
      homework,
      narrative: `${group.length} session(s) completed this month${
        avgEngagement != null ? `, average engagement ${avgEngagement}/3` : ''
      }.`,
    };

    const existing = await this.summaries.findOne({
      where: { contractId, wardId, periodStart: period.periodStart },
    });
    if (existing) {
      existing.periodEnd = period.periodEnd;
      existing.sessionsCompleted = group.length;
      existing.avgEngagement = avgEngagement;
      existing.summary = summary;
      await this.summaries.save(existing);
      return;
    }

    await this.summaries.save(
      this.summaries.create({
        contractId,
        wardId,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        sessionsCompleted: group.length,
        avgEngagement,
        summary,
      }),
    );
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (contract) {
      await this.notifications.record({
        userId: contract.parentId,
        template: 'progress_summary_ready',
        payload: { contractId, wardId, periodStart: period.periodStart },
      });
    }
  }
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** UTC calendar-month range for the month preceding `now`. */
function previousMonth(now: Date): MonthPeriod {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth(); // 0-based, current month
  const start = new Date(Date.UTC(y, m - 1, 1));
  const endExclusive = new Date(Date.UTC(y, m, 1));
  const lastDay = new Date(Date.UTC(y, m, 0)); // day 0 of current month = last day of prev
  return {
    start,
    endExclusive,
    periodStart: `${start.getUTCFullYear()}-${pad(start.getUTCMonth() + 1)}-01`,
    periodEnd: `${lastDay.getUTCFullYear()}-${pad(lastDay.getUTCMonth() + 1)}-${pad(
      lastDay.getUTCDate(),
    )}`,
  };
}

/** Public helper so the admin trigger / tests can target a specific month. */
export function monthPeriodFor(year: number, month1to12: number): MonthPeriod {
  const m = month1to12 - 1;
  const start = new Date(Date.UTC(year, m, 1));
  const endExclusive = new Date(Date.UTC(year, m + 1, 1));
  const lastDay = new Date(Date.UTC(year, m + 1, 0));
  return {
    start,
    endExclusive,
    periodStart: `${year}-${pad(month1to12)}-01`,
    periodEnd: `${year}-${pad(month1to12)}-${pad(lastDay.getUTCDate())}`,
  };
}
