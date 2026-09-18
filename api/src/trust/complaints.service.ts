import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { WELFARE_COMPLAINT_CATEGORIES, type ConductComplaintDto } from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { ConductComplaint, User } from '../database/entities';
import { CreateComplaintDto } from './dto/create-complaint.dto';
import { SafeguardingService } from './safeguarding.service';
import { toComplaintDto } from './trust-view';

/**
 * Conduct complaints (Phase 5). Each complaint is recorded, then handed to the
 * safeguarding evaluator which applies the two-tier auto-pause policy.
 */
@Injectable()
export class ComplaintsService {
  constructor(
    @InjectRepository(ConductComplaint) private readonly complaints: Repository<ConductComplaint>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly safeguarding: SafeguardingService,
    private readonly audit: AuditService,
  ) {}

  async create(userId: string, dto: CreateComplaintDto): Promise<ConductComplaintDto> {
    const teacher = await this.users.findOne({ where: { id: dto.teacherId } });
    if (!teacher || teacher.role !== 'teacher') {
      throw new NotFoundException('Teacher not found');
    }
    const isWelfare = (WELFARE_COMPLAINT_CATEGORIES as readonly string[]).includes(dto.category);
    const complaint = await this.complaints.save(
      this.complaints.create({
        teacherId: dto.teacherId,
        complainantId: userId ?? null,
        category: dto.category,
        detail: dto.detail ?? null,
        isWelfare,
      }),
    );
    await this.audit.record({
      actorId: userId,
      action: 'complaint.created',
      entityType: 'conduct_complaints',
      entityId: complaint.id,
      changes: { category: dto.category, isWelfare },
    });
    await this.safeguarding.evaluate(dto.teacherId, { welfare: isWelfare });
    return toComplaintDto(complaint);
  }

  listForTeacher(teacherId: string): Promise<ConductComplaintDto[]> {
    return this.complaints
      .find({ where: { teacherId }, order: { createdAt: 'DESC' } })
      .then((rows) => rows.map(toComplaintDto));
  }

  /**
   * Every complaint, newest first — the ops view.
   *
   * The admin route previously returned `[]` unless a `teacherId` was supplied,
   * so a complaint that did NOT trip the auto-pause threshold was recorded,
   * audited and then seen by no human: an operator can only pass an id they
   * already have. One or two complaints against a tutor working with children
   * sat invisible until the automatic third strike.
   */
  async list(teacherId?: string, limit = 200): Promise<ConductComplaintDto[]> {
    const rows = await this.complaints.find({
      where: teacherId ? { teacherId } : {},
      order: { createdAt: 'DESC' },
      take: limit,
    });
    if (rows.length === 0) return [];
    const teachers = await this.users.find({
      where: { id: In([...new Set(rows.map((r) => r.teacherId))]) },
    });
    const names = new Map(teachers.map((t) => [t.id, t.fullName]));
    return rows.map((r) => ({ ...toComplaintDto(r), teacherName: names.get(r.teacherId) ?? null }));
  }
}
