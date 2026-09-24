import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, MoreThanOrEqual, Not, Repository } from 'typeorm';
import type {
  CompletionRateKpiDto,
  DisputeResolutionKpiDto,
  LiveOpsDto,
  PayoutSuccessKpiDto,
  TeacherRetentionKpiDto,
} from '@sua/shared';
import {
  Dispute,
  Payout,
  SafeguardingCase,
  Session,
  SessionEvent,
  TeacherProfile,
} from '../database/entities';

/**
 * Operational KPIs (Phase 5, architecture §9). Each computes over the
 * transactional/event tables and also emits a structured `kpi.*` log line so the
 * analytics layer never scrapes production tables.
 */
@Injectable()
export class AdminKpiService {
  private readonly logger = new Logger('Kpi');

  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(SessionEvent) private readonly sessionEvents: Repository<SessionEvent>,
    @InjectRepository(Dispute) private readonly disputes: Repository<Dispute>,
    @InjectRepository(Payout) private readonly payouts: Repository<Payout>,
    @InjectRepository(TeacherProfile) private readonly teachers: Repository<TeacherProfile>,
    @InjectRepository(SafeguardingCase) private readonly cases: Repository<SafeguardingCase>,
  ) {}

  /** Verified sessions ÷ all scheduled sessions (verifiedAt is set only on genuine verification). */
  async completionRate(): Promise<CompletionRateKpiDto> {
    const scheduled = await this.sessions.count();
    const completed = await this.sessions.count({ where: { verifiedAt: Not(IsNull()) } });
    const value = scheduled ? completed / scheduled : 0;
    this.logger.log(
      `kpi.session_completion_rate completed=${completed} scheduled=${scheduled} value=${value.toFixed(4)}`,
    );
    return {
      metric: 'session_completion_rate',
      value,
      unit: 'ratio',
      sampleSize: scheduled,
      computedAt: new Date().toISOString(),
      scheduled,
      completed,
    };
  }

  /** Mean hours from dispute creation to resolution. */
  async disputeResolutionTime(): Promise<DisputeResolutionKpiDto> {
    const resolved = await this.disputes.find({ where: { status: 'resolved' } });
    const durations = resolved
      .filter((d) => d.resolvedAt)
      .map((d) => (d.resolvedAt!.getTime() - d.createdAt.getTime()) / 3_600_000);
    const averageHours = durations.length
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : null;
    this.logger.log(
      `kpi.dispute_resolution_time resolved=${durations.length} avg_hours=${averageHours?.toFixed(2) ?? 'n/a'}`,
    );
    return {
      metric: 'dispute_resolution_time',
      value: averageHours ?? 0,
      unit: 'hours',
      sampleSize: durations.length,
      computedAt: new Date().toISOString(),
      resolvedCount: durations.length,
      averageHours,
    };
  }

  /** Successful payouts ÷ (paid + failed). */
  async payoutSuccessRate(): Promise<PayoutSuccessKpiDto> {
    const paid = await this.payouts.count({ where: { status: 'paid' } });
    const failed = await this.payouts.count({ where: { status: 'failed' } });
    const total = paid + failed;
    const value = total ? paid / total : 0;
    this.logger.log(`kpi.payout_success_rate paid=${paid} failed=${failed} value=${value.toFixed(4)}`);
    return {
      metric: 'payout_success_rate',
      value,
      unit: 'ratio',
      sampleSize: total,
      computedAt: new Date().toISOString(),
      paid,
      failed,
    };
  }

  /** Approved teachers with ≥1 verified session ÷ all approved teachers. */
  async teacherRetention(): Promise<TeacherRetentionKpiDto> {
    const approved = await this.teachers.count({ where: { verificationStatus: 'approved' } });
    const rows = await this.sessions.find({
      where: { verifiedAt: Not(IsNull()) },
      select: { teacherId: true },
    });
    const retained = new Set(rows.map((r) => r.teacherId)).size;
    const value = approved ? retained / approved : 0;
    this.logger.log(
      `kpi.teacher_retention approved=${approved} retained=${retained} value=${value.toFixed(4)}`,
    );
    return {
      metric: 'teacher_retention',
      value,
      unit: 'ratio',
      sampleSize: approved,
      computedAt: new Date().toISOString(),
      approved,
      retained,
    };
  }

  /** Live-ops snapshot for the operations dashboard. */
  async liveOps(): Promise<LiveOpsDto> {
    const since = new Date(Date.now() - 24 * 3_600_000);
    const [openSessions, recentLate, recentNoShow, recentNoAccess, openDisputes, openCases] =
      await Promise.all([
        this.sessions.count({ where: { status: 'open' } }),
        this.sessionEvents.count({
          where: { eventType: 'teacher_late', createdAt: MoreThanOrEqual(since) },
        }),
        this.sessionEvents.count({
          where: { eventType: 'teacher_no_show', createdAt: MoreThanOrEqual(since) },
        }),
        // DISTINCT sessions, not events: a contested no-access claim records a
        // second `parent_not_available` when the ruling or a withdrawal puts
        // the session back, and one wasted trip must not read as two on the
        // ops dashboard.
        this.sessionEvents
          .createQueryBuilder('e')
          .select('COUNT(DISTINCT e.session_id)', 'n')
          .where('e.event_type = :t', { t: 'parent_not_available' })
          .andWhere('e.created_at >= :since', { since })
          .getRawOne<{ n: string }>()
          .then((r) => Number(r?.n ?? 0)),
        this.disputes.count({
          where: { status: In(['open', 'evidence_gathering', 'under_review']) },
        }),
        this.cases.count({ where: { status: In(['open', 'investigating']) } }),
      ]);
    return {
      openSessions,
      recentLate,
      recentNoShow,
      recentNoAccess,
      openDisputes,
      openSafeguardingCases: openCases,
      generatedAt: new Date().toISOString(),
    };
  }
}
