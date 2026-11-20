import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type {
  WelfareReportCategory,
  WelfareReportDetailDto,
  WelfareReportDto,
  WelfareReportStatus,
} from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../compliance/crypto.service';
import { User, Ward, WelfareReport } from '../database/entities';
import { CreateWelfareReportDto } from './dto/create-welfare-report.dto';
import { ResolveWelfareReportDto } from './dto/resolve-welfare-report.dto';

/**
 * Welfare concerns raised BY a tutor/parent ABOUT a child or household.
 *
 * Distinct from `conduct_complaints`, which is teacher-as-subject and drives the
 * tutor auto-pause. Every verified tutor signs a declaration promising to report
 * concerns "immediately through the app"; this is that path.
 *
 * TRIAGE IS ALERT-ONLY, deliberately. Filing pages the admins for same-day human
 * review and changes nothing else:
 *  - no auto-pause — suspending a family's tutoring on one unverified report
 *    could cut a child off from the adult who noticed something;
 *  - the parent is NOT notified — in a genuine child-protection case they may be
 *    the subject of the concern, and telling them first can put the child at
 *    greater risk.
 */
@Injectable()
export class WelfareReportsService {
  private readonly logger = new Logger('Welfare');

  constructor(
    @InjectRepository(WelfareReport) private readonly reports: Repository<WelfareReport>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
  ) {}

  async create(reporterId: string, dto: CreateWelfareReportDto): Promise<WelfareReportDto> {
    const report = await this.reports.save(
      this.reports.create({
        reporterId,
        contractId: dto.contractId ?? null,
        wardId: dto.wardId ?? null,
        category: dto.category,
        // Encrypted at rest — a narrative about a child is the most sensitive
        // free text in the product.
        detail: this.crypto.encryptField(dto.detail),
        status: 'open',
      }),
    );

    // The audit row records THAT a report was filed, never its contents.
    await this.audit.record({
      actorId: reporterId,
      action: 'welfare_report.created',
      entityType: 'welfare_reports',
      entityId: report.id,
      changes: { category: dto.category },
    });

    const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
    await this.notifications.recordMany(
      admins.map((a) => ({
        userId: a.id,
        template: 'ops_welfare_report' as const,
        payload: { reportId: report.id, category: dto.category },
      })),
    );
    this.logger.warn(`alert.welfare_report report=${report.id} category=${dto.category}`);

    return this.toDto(report, null, null);
  }

  /** Queue listing — deliberately WITHOUT the narrative (need-to-know only). */
  async list(status?: WelfareReportStatus): Promise<WelfareReportDto[]> {
    const rows = await this.reports.find({
      where: status ? { status } : {},
      order: { createdAt: 'DESC' },
      take: 200,
    });
    const names = await this.namesFor(rows);
    return rows.map((r) => this.toDto(r, names.reporters.get(r.reporterId) ?? null, names.wards.get(r.wardId ?? '') ?? null));
  }

  /**
   * Decrypts the narrative, so each opening is recorded: the published privacy
   * policy says administrator access to safeguarding reports is logged, and this
   * is the only place a report's account can be read. The audit row names who
   * opened which report, never what it says.
   */
  async getDetail(id: string, viewerId: string): Promise<WelfareReportDetailDto> {
    const report = await this.reports.findOne({ where: { id } });
    if (!report) throw new NotFoundException('Welfare report not found');
    await this.audit.record({
      actorId: viewerId,
      action: 'welfare_report.opened',
      entityType: 'welfare_reports',
      entityId: report.id,
    });
    const names = await this.namesFor([report]);
    return {
      ...this.toDto(report, names.reporters.get(report.reporterId) ?? null, names.wards.get(report.wardId ?? '') ?? null),
      detail: this.crypto.decryptField(report.detail),
      resolutionNote: report.resolutionNote,
    };
  }

  async resolve(
    adminId: string,
    id: string,
    dto: ResolveWelfareReportDto,
  ): Promise<WelfareReportDto> {
    const report = await this.reports.findOne({ where: { id } });
    if (!report) throw new NotFoundException('Welfare report not found');
    report.status = 'resolved';
    report.outcome = dto.outcome;
    report.resolutionNote = dto.note ?? null;
    report.resolvedAt = new Date();
    report.assignedTo = report.assignedTo ?? adminId;
    await this.reports.save(report);
    await this.audit.record({
      actorId: adminId,
      action: 'welfare_report.resolved',
      entityType: 'welfare_reports',
      entityId: report.id,
      changes: { outcome: dto.outcome },
    });

    // Close the loop with whoever raised it. Every verified tutor signs a
    // declaration promising to report concerns through the app; a path that
    // swallows them without a word is how people stop using it and start
    // escalating off-platform instead.
    //
    // The outcome is deliberately NOT sent, and neither is the resolution note:
    // `referred_externally` would tell a tutor that Sua reported this family to
    // an outside agency, and that tutor is in the family's home twice a week.
    // Same need-to-know rule that keeps the narrative admin-only.
    await this.notifications.record({
      userId: report.reporterId,
      template: 'welfare_report_resolved',
      payload: { reportId: report.id },
    });

    return this.toDto(report, null, null);
  }

  /**
   * The reporter's own reports, so they can see a concern was received and that
   * a human has since closed it.
   *
   * Scoped down from the admin view: `outcome` and `assignedTo` are withheld (see
   * `resolve` — the outcome is need-to-know, and the reviewer's identity is not
   * the reporter's business), and the narrative was never in this DTO at all. The
   * ward's first name IS resolved: it is a child they already teach, it discloses
   * nothing new, and with two reports open it is the only way to tell them apart.
   */
  async listMine(reporterId: string): Promise<WelfareReportDto[]> {
    const rows = await this.reports.find({ where: { reporterId }, order: { createdAt: 'DESC' } });
    const names = await this.namesFor(rows);
    return rows.map((r) => ({
      ...this.toDto(r, null, names.wards.get(r.wardId ?? '') ?? null),
      outcome: null,
      assignedTo: null,
    }));
  }

  private async namesFor(rows: WelfareReport[]) {
    const reporterIds = [...new Set(rows.map((r) => r.reporterId))];
    const wardIds = [...new Set(rows.map((r) => r.wardId).filter((v): v is string => !!v))];
    const [reporters, wards] = await Promise.all([
      reporterIds.length ? this.users.find({ where: { id: In(reporterIds) } }) : [],
      wardIds.length ? this.wards.find({ where: { id: In(wardIds) } }) : [],
    ]);
    return {
      reporters: new Map(reporters.map((u) => [u.id, u.fullName])),
      // First name only — the queue never needs a child's full identity.
      wards: new Map(wards.map((w) => [w.id, w.fullName.split(' ')[0]])),
    };
  }

  private toDto(r: WelfareReport, reporterName: string | null, wardName: string | null): WelfareReportDto {
    return {
      id: r.id,
      reporterId: r.reporterId,
      reporterName,
      contractId: r.contractId,
      wardId: r.wardId,
      wardName,
      category: r.category as WelfareReportCategory,
      status: r.status as WelfareReportStatus,
      assignedTo: r.assignedTo,
      outcome: (r.outcome as WelfareReportDto['outcome']) ?? null,
      createdAt: r.createdAt.toISOString(),
      resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
    };
  }
}
