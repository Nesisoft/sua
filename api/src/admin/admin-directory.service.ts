import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, Repository, type SelectQueryBuilder } from 'typeorm';
import {
  DIRECTORY_MAX_RESULTS,
  DIRECTORY_MIN_QUERY,
  USER_ROLES,
  type DirectoryContractDto,
  type DirectoryUserDto,
  type UserRole,
} from '@sua/shared';
import { Contract, ContractSubject, User, Ward } from '../database/entities';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Roles a directory search can ever return. The System Sentinel is not a person. */
const SEARCHABLE_ROLES = USER_ROLES.filter((r) => r !== 'system');

/**
 * What an operator typed, read the way they meant it.
 *
 * Three shapes, decided by content rather than a mode switch the operator has to
 * pick: a UUID they copied from a log is an exact id; anything with a letter is
 * a name; otherwise it is a phone number. Names match word by word in any order,
 * so "Mensah Ama" finds "Ama Mensah". A phone is matched on its digits, and a
 * leading 0 is dropped because that is how a Ghanaian writes a mobile number
 * locally ("024 455 6677") while it is stored in E.164 ("+233244556677").
 */
export interface DirectoryQuery {
  id?: string;
  nameTokens?: string[];
  phoneDigits?: string;
}

export function parseDirectoryQuery(raw: string | undefined | null): DirectoryQuery | null {
  const q = (raw ?? '').trim();
  if (q.length < DIRECTORY_MIN_QUERY) return null;
  if (UUID.test(q)) return { id: q.toLowerCase() };
  if (/\p{L}/u.test(q)) {
    const nameTokens = q.split(/\s+/).filter(Boolean);
    return nameTokens.length ? { nameTokens } : null;
  }
  let digits = q.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = digits.slice(1);
  // Two digits match half the directory; three is the least that narrows it.
  return digits.length >= 3 ? { phoneDigits: digits } : null;
}

/** Escape LIKE's wildcards so a typed `%` or `_` is matched literally. */
function likeContains(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Roles from a comma-separated query value, ignoring anything that is not one. */
export function parseRoles(raw: string | undefined | null): UserRole[] | undefined {
  if (!raw) return undefined;
  const wanted = raw
    .split(',')
    .map((r) => r.trim())
    .filter((r): r is UserRole => (SEARCHABLE_ROLES as readonly string[]).includes(r));
  return wanted.length ? wanted : undefined;
}

/**
 * Find people and arrangements by what an operator knows about them — a name or
 * a phone number — so no console action needs a typed UUID.
 *
 * Read-only and admin-only. It returns what the console already shows elsewhere
 * (the verification queue and the refunds worklist both carry full names and
 * phone numbers), so it discloses nothing new to its audience; what it removes is
 * the need to copy an id out of a browser URL before acting on someone.
 */
@Injectable()
export class AdminDirectoryService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ContractSubject) private readonly lines: Repository<ContractSubject>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
  ) {}

  async searchUsers(raw: string | undefined, roles?: UserRole[]): Promise<DirectoryUserDto[]> {
    const query = parseDirectoryQuery(raw);
    if (!query) return [];
    const rows = await this.matchUsers(query, roles ?? [...SEARCHABLE_ROLES], DIRECTORY_MAX_RESULTS);
    return rows.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      phoneE164: u.phoneE164,
      role: u.role,
      status: u.status,
    }));
  }

  async searchContracts(raw: string | undefined): Promise<DirectoryContractDto[]> {
    const query = parseDirectoryQuery(raw);
    if (!query) return [];

    const qb = this.contracts.createQueryBuilder('c');
    if (query.id) {
      // An id from a log could be the contract's own, or either party's.
      qb.where('c.id = :id OR c.parent_id = :id OR c.teacher_id = :id', { id: query.id });
    } else {
      // Generous inner limits: one popular tutor can sit on many contracts, and
      // the outer limit is what the operator actually sees.
      const people = await this.matchUsers(query, ['parent', 'teacher'], 100);
      const peopleIds = people.map((u) => u.id);
      const wardContractIds = query.nameTokens ? await this.contractsForWardNames(query.nameTokens) : [];
      if (!peopleIds.length && !wardContractIds.length) return [];
      qb.where(
        new Brackets((w) => {
          if (peopleIds.length) {
            w.orWhere('c.parent_id IN (:...people)', { people: peopleIds });
            w.orWhere('c.teacher_id IN (:...people)', { people: peopleIds });
          }
          if (wardContractIds.length) w.orWhere('c.id IN (:...wardContracts)', { wardContracts: wardContractIds });
        }),
      );
    }
    const found = await qb.orderBy('c.created_at', 'DESC').limit(DIRECTORY_MAX_RESULTS).getMany();
    return this.describeContracts(found);
  }

  // --- internals -------------------------------------------------------------

  private matchUsers(query: DirectoryQuery, roles: UserRole[], limit: number): Promise<User[]> {
    const qb: SelectQueryBuilder<User> = this.users
      .createQueryBuilder('u')
      .where('u.role IN (:...roles)', { roles });
    if (query.id) {
      qb.andWhere('u.id = :id', { id: query.id });
    } else if (query.nameTokens) {
      query.nameTokens.forEach((token, i) => {
        qb.andWhere(`u.full_name ILIKE :t${i} ESCAPE '\\'`, { [`t${i}`]: likeContains(token) });
      });
    } else if (query.phoneDigits) {
      qb.andWhere(`u.phone_e164 LIKE :phone ESCAPE '\\'`, { phone: likeContains(query.phoneDigits) });
    }
    return qb.orderBy('u.full_name', 'ASC', 'NULLS LAST').limit(limit).getMany();
  }

  /** Contracts on which a child whose name matches every token is taught. */
  private async contractsForWardNames(tokens: string[]): Promise<string[]> {
    const qb = this.wards.createQueryBuilder('w').select('w.id', 'id');
    tokens.forEach((token, i) => {
      qb.andWhere(`w.full_name ILIKE :t${i} ESCAPE '\\'`, { [`t${i}`]: likeContains(token) });
    });
    const wardIds = (await qb.limit(100).getRawMany<{ id: string }>()).map((r) => r.id);
    if (!wardIds.length) return [];
    const lines = await this.lines.find({ where: { wardId: In(wardIds) }, select: ['contractId'] });
    return [...new Set(lines.map((l) => l.contractId))];
  }

  /** Names for a batch of contracts: two lookups for the whole list, never one per row. */
  private async describeContracts(found: Contract[]): Promise<DirectoryContractDto[]> {
    if (!found.length) return [];
    const partyIds = [...new Set(found.flatMap((c) => [c.parentId, c.teacherId]))];
    const people = await this.users.find({ where: { id: In(partyIds) }, select: ['id', 'fullName'] });
    const nameOf = new Map(people.map((u) => [u.id, u.fullName]));

    const lines = await this.lines.find({
      where: { contractId: In(found.map((c) => c.id)) },
      select: ['contractId', 'wardId'],
    });
    const wardIds = [...new Set(lines.map((l) => l.wardId))];
    const wards = wardIds.length
      ? await this.wards.find({ where: { id: In(wardIds) }, select: ['id', 'fullName'] })
      : [];
    const firstName = new Map(wards.map((w) => [w.id, w.fullName.trim().split(/\s+/)[0] ?? '']));
    const wardsByContract = new Map<string, string[]>();
    for (const l of lines) {
      const name = firstName.get(l.wardId);
      if (!name) continue;
      const list = wardsByContract.get(l.contractId) ?? [];
      if (!list.includes(name)) list.push(name);
      wardsByContract.set(l.contractId, list);
    }

    return found.map((c) => ({
      id: c.id,
      status: c.status,
      parentId: c.parentId,
      parentName: nameOf.get(c.parentId) ?? null,
      teacherId: c.teacherId,
      teacherName: nameOf.get(c.teacherId) ?? null,
      wardNames: wardsByContract.get(c.id) ?? [],
      startDate: c.startDate ?? null,
      confirmed: c.confirmedBy != null,
    }));
  }
}
