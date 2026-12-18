import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { teacherPhotoUrl } from '../teachers/teacher-photo-url';
import { randomBytes } from 'crypto';
import { In, IsNull, Repository, type FindOptionsWhere } from 'typeorm';
import type {
    CheckinTokenResponse,
    SessionDetailDto,
    SessionDto,
    SessionLogDto,
    SessionStatus,
    StudentJoinCodeResponse,
    VirtualJoinResponse,
} from '@sua/shared';
import {
    checkinOpensAt,
    isAllowedMeetingLink,
    MEETING_LINK_REFUSED,
    RESOLVABLE_STUCK_STATUSES,
    type MeetingRoomBy,
    type StuckSessionOutcome,
} from '@sua/shared';
import { roomBy, visibleRoomLink } from '../contracts/meeting-rooms/room-visibility';
import { NotificationsService } from '../comms/notifications.service';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import { assertWardDeviceCheckin } from '../parents/ward-device-switch';
import {
    CheckinToken,
    Contract,
    ContractSubject,
    ContractSubjectTopic,
    CurriculumLevel,
    Session,
    SessionEvent,
    SessionLog,
    Subject,
    TeacherProfile,
    User,
    Ward,
} from '../database/entities';
import { WardDeviceService } from '../parents/ward-device.service';
import { RedisService } from '../redis/redis.service';
import { checkinTokenHash, generateNonce, verifyCheckinToken } from './checkin-token';
import { assertCheckinOpen } from './checkin-window';
import { SessionEventsService } from './session-events.service';
import { NoAccessDto } from './dto/no-access.dto';
import { ScanDto } from './dto/scan.dto';
import { SubmitSessionLogDto } from './dto/submit-session-log.dto';
import { VirtualOpenDto } from './dto/virtual-open.dto';
import { WardScanDto } from './dto/ward-scan.dto';

@Injectable()
export class SessionLifecycleService {
    constructor(
        @InjectRepository(Session) private readonly sessions: Repository<Session>,
        @InjectRepository(CheckinToken) private readonly tokens: Repository<CheckinToken>,
        @InjectRepository(SessionLog) private readonly logs: Repository<SessionLog>,
        @InjectRepository(SessionEvent) private readonly sessionEvents: Repository<SessionEvent>,
        @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
        @InjectRepository(ContractSubject)
        private readonly contractSubjects: Repository<ContractSubject>,
        @InjectRepository(ContractSubjectTopic)
        private readonly contractSubjectTopics: Repository<ContractSubjectTopic>,
        @InjectRepository(Subject) private readonly subjects: Repository<Subject>,
        @InjectRepository(CurriculumLevel) private readonly levels: Repository<CurriculumLevel>,
        @InjectRepository(Ward) private readonly wards: Repository<Ward>,
        @InjectRepository(User) private readonly users: Repository<User>,
        @InjectRepository(TeacherProfile)
        private readonly teacherProfiles: Repository<TeacherProfile>,
        private readonly events: SessionEventsService,
        private readonly notifications: NotificationsService,
        private readonly wardDevices: WardDeviceService,
        private readonly redis: RedisService,
        private readonly config: AppConfigService,
        private readonly audit: AuditService,
    ) { }

    private get secret(): string {
        return this.config.env.CHECKIN_TOKEN_SECRET;
    }

    // --- in-person check-in (§6) ---

    async arrive(teacherId: string, sessionId: string): Promise<CheckinTokenResponse> {
        const session = await this.mustSession(sessionId);
        if (session.teacherId !== teacherId) throw new ForbiddenException('Not your session');
        await this.assertContractNotSuspended(session);
        if (session.mode !== 'in_person') {
            throw new BadRequestException('Virtual sessions open by dual-tap, not a scan');
        }
        if (!['scheduled', 'reminded', 'teacher_arrived'].includes(session.status)) {
            throw new BadRequestException(`Cannot arrive from status '${session.status}'`);
        }
        // The first arrival opens the check-in, so it is the one held to the
        // window. Re-showing the code after that (teacher_arrived) is not.
        if (session.status !== 'teacher_arrived') {
            assertCheckinOpen(session.scheduledStart);
        }
        const token = await this.mintToken(sessionId, 'open', teacherId);
        if (session.status !== 'teacher_arrived') {
            await this.events.transition(session, 'teacher_arrived', {
                eventType: 'teacher_arrived',
                actorId: teacherId,
            });
        }
        await this.events.recordEvent(sessionId, 'qr_generated', teacherId, { kind: 'open' });
        return token;
    }

    async scanOpenByParent(
        parentId: string,
        sessionId: string,
        dto: ScanDto,
        origin?: string,
    ): Promise<SessionDto> {
        const session = await this.mustSession(sessionId);
        await this.assertContractParent(session, parentId);
        return this.openWithToken(session, dto, { type: 'parent', userId: parentId }, origin);
    }

    async scanOpenByWardDevice(
        sessionId: string,
        dto: WardScanDto,
        origin?: string,
    ): Promise<SessionDto> {
        // Decision 5A: switched off for the pilot, before anything is looked up.
        assertWardDeviceCheckin(this.config.env.WARD_DEVICE_CHECKIN_ENABLED);
        const session = await this.mustSession(sessionId);
        const device = await this.wardDevices.validateScanCredential(dto.wardDeviceId, dto.deviceSecret);
        if (!device || device.wardId !== session.wardId) {
            throw new UnauthorizedException('Invalid ward device credential');
        }
        return this.openWithToken(session, dto, { type: 'ward', wardDeviceId: device.id }, origin);
    }

    async closeCode(parentId: string, sessionId: string): Promise<CheckinTokenResponse> {
        const session = await this.mustSession(sessionId);
        await this.assertContractParent(session, parentId);
        if (session.status !== 'open') {
            throw new BadRequestException('Session is not open');
        }
        const token = await this.mintToken(sessionId, 'close', parentId);
        await this.events.recordEvent(sessionId, 'close_code_generated', parentId, { kind: 'close' });
        return token;
    }

    async scanClose(
        teacherId: string,
        sessionId: string,
        dto: ScanDto,
        origin?: string,
    ): Promise<SessionDto> {
        const session = await this.mustSession(sessionId);
        if (session.teacherId !== teacherId) throw new ForbiddenException('Not your session');
        if (session.status !== 'open') throw new BadRequestException('Session is not open');
        await this.consumeToken(session, 'close', dto.nonce, teacherId);
        session.closedAt = new Date();
        session.durationMinutes = session.openedAt
            ? Math.max(0, Math.round((session.closedAt.getTime() - session.openedAt.getTime()) / 60_000))
            : null;
        await this.events.transition(session, 'closed', {
            eventType: 'session_closed',
            actorId: teacherId,
        });
        return this.buildDto(session, origin);
    }

    // --- virtual (dual-tap within the join window) ---

    async virtualJoin(
        userId: string,
        role: 'teacher' | 'parent',
        sessionId: string,
        dto: VirtualOpenDto,
    ): Promise<VirtualJoinResponse> {
        const session = await this.mustSession(sessionId);
        if (session.mode !== 'virtual') throw new BadRequestException('Not a virtual session');
        if (role === 'teacher') {
            if (session.teacherId !== userId) throw new ForbiddenException('Not your session');
        } else {
            await this.assertContractParent(session, userId);
        }
        await this.assertContractNotSuspended(session);
        return this.applyVirtualJoin(session, role, { actorId: userId, externalLink: dto.externalLink });
    }

    /**
     * Where the student's join link points.
     *
     * The API serves the join page itself (`GET /join/:code`), so by default the
     * link is built from the origin the request arrived on — correct on localhost,
     * on Render, and on any future host, with nothing to configure. Set
     * `STUDENT_JOIN_LINK_BASE` to override, e.g. once a real web front end exists.
     *
     * The old default was a hardcoded `https://sua.gh/join`, a domain that does not
     * resolve — every link handed to a child was dead.
     *
     * The Host header is client-supplied and therefore spoofable, but the only
     * person who sees this link is the parent who asked for it and the child they
     * send it to; redemption is still validated server-side against Redis, so a
     * forged origin gains nothing.
     */
    private joinLinkBase(origin?: string): string {
        const configured = this.config.env.STUDENT_JOIN_LINK_BASE?.trim();
        if (configured) return configured.replace(/\/+$/, '');
        if (origin) return `${origin.replace(/\/+$/, '')}/join`;
        // Last resort: a relative path still works when opened from the API's own host.
        return '/join';
    }

    /**
     * Account-free student join (Phase 7): the parent issues a one-time code for a
     * virtual session and shares it with the student. Redis-backed, single-use, TTL.
     */
    async issueStudentJoinCode(
        parentId: string,
        sessionId: string,
        /** Public origin of the request, e.g. `https://sua-api-poeu.onrender.com`. */
        origin?: string,
    ): Promise<StudentJoinCodeResponse> {
        const session = await this.mustSession(sessionId);
        await this.assertContractParent(session, parentId);
        if (session.mode !== 'virtual') {
            throw new BadRequestException('Student join links are only for virtual sessions');
        }
        if (!['scheduled', 'reminded', 'open'].includes(session.status)) {
            throw new BadRequestException(`Cannot issue a join code from status '${session.status}'`);
        }
        await this.assertContractNotSuspended(session);

        const code = randomBytes(4).toString('hex'); // 8 hex chars, human-shareable
        // The code can only be used once check-in opens, so it lives until the
        // usual lifetime AFTER that. A link a parent sends the evening before
        // would otherwise expire before the child could use it.
        const untilOpen = Math.max(0, checkinOpensAt(session.scheduledStart).getTime() - Date.now());
        const ttl = this.config.env.STUDENT_JOIN_CODE_TTL_SECONDS + Math.ceil(untilOpen / 1000);
        await this.redis.client.set(
            `sjoin:${code}`,
            JSON.stringify({ sessionId, parentId, wardId: session.wardId }),
            'EX',
            ttl,
        );
        await this.audit.record({
            actorId: parentId,
            action: 'session.student_join_code_issued',
            entityType: 'sessions',
            entityId: sessionId,
        });
        return {
            sessionId,
            code,
            link: `${this.joinLinkBase(origin)}/${code}`,
            expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
        };
    }

    /**
     * The student redeems the one-time code (no login) — performs the parent-side
     * "join" tap; the session opens if the teacher has already joined. The
     * attendance stays tied to the parent's account (actor = parent).
     */
    async redeemStudentJoin(code: string): Promise<VirtualJoinResponse> {
        const key = `sjoin:${code}`;
        const raw = await this.redis.client.get(key);
        if (!raw) {
            throw new BadRequestException('Invalid or expired join code');
        }
        const { sessionId, parentId } = JSON.parse(raw) as { sessionId: string; parentId: string };
        const session = await this.mustSession(sessionId);
        // Checked BEFORE the code is spent: a child who taps the link early must
        // be able to use the same link once the window opens, not need a new one.
        if (['scheduled', 'reminded'].includes(session.status)) {
            assertCheckinOpen(session.scheduledStart);
        }
        await this.redis.client.del(key); // single-use
        if (session.mode !== 'virtual') throw new BadRequestException('Not a virtual session');
        await this.assertContractNotSuspended(session);
        const result = await this.applyVirtualJoin(session, 'parent', {
            actorId: parentId,
            viaStudent: true,
        });
        await this.notifications.record({
            userId: parentId,
            template: 'ward_joined_session',
            payload: { sessionId, viaStudent: true },
        });
        return result;
    }

    /** Shared dual-tap join: mark this side joined; open when both sides are in. */
    private async applyVirtualJoin(
        session: Session,
        role: 'teacher' | 'parent',
        opts: { actorId: string; externalLink?: string; viaStudent?: boolean },
    ): Promise<VirtualJoinResponse> {
        if (!['scheduled', 'reminded', 'open'].includes(session.status)) {
            throw new BadRequestException(`Cannot join from status '${session.status}'`);
        }
        // Joining a lesson that is already open is a rejoin (a dropped call) and
        // is always allowed; only the taps that START the lesson wait for the window.
        if (session.status !== 'open') {
            assertCheckinOpen(session.scheduledStart);
        }
        // A link sent with the join is the TUTOR's room, under the tutor setting
        // only. The join route admits both parties, so without this a PARENT
        // could supply a link and (since a join-time link becomes the contract's
        // standing room) redirect every later lesson to a room they control.
        if (opts.externalLink && role !== 'teacher') {
            throw new ForbiddenException('Only the tutor can set the meeting link.');
        }
        const contract = await this.contracts.findOne({ where: { id: session.contractId } });
        // Under the Google setting, or for a contract with a room Sua created, the
        // room is Sua's and a link sent with the join is ignored. Ignored, not
        // refused: older Sua Tutor builds still send the link they had on screen,
        // and a refused join would stop the lesson opening at all.
        const suaRoom = !!contract && roomBy(contract, this.config.env.MEETING_ROOM_PROVIDER) === 'sua';
        const tutorLink = suaRoom ? undefined : opts.externalLink;
        if (tutorLink && !isAllowedMeetingLink(tutorLink)) {
            throw new BadRequestException(MEETING_LINK_REFUSED);
        }
        const windowSec = this.config.env.VIRTUAL_JOIN_WINDOW_MINUTES * 60;
        await this.redis.client.set(`vjoin:${session.id}:${role}`, '1', 'EX', windowSec);
        // Hold the link across the two taps. The payload is only written when the
        // session OPENS, so a tutor who joins first would otherwise lose their link
        // the moment the parent's join is the one that opens it.
        const linkKey = `vjoin:${session.id}:link`;
        if (tutorLink) {
            await this.redis.client.set(linkKey, tutorLink, 'EX', windowSec);
        }
        const other = role === 'teacher' ? 'parent' : 'teacher';
        const bothJoined = (await this.redis.client.exists(`vjoin:${session.id}:${other}`)) === 1;

        // Whatever this caller supplied, else the other side's link from this join
        // window, else the contract's standing room. Resolved on EVERY join, not
        // only the one that opens the session: a student who joins first still needs
        // to know where the lesson is. Under Sua's rooms only the standing room
        // counts, and only while the arrangement is live and the room open.
        const held = suaRoom ? null : await this.redis.client.get(linkKey);
        const externalLink =
            tutorLink ??
            (held && isAllowedMeetingLink(held) ? held : undefined) ??
            (contract ? visibleRoomLink(contract) : undefined);

        // A link supplied at join time also becomes the contract's standing room.
        // This preserves the pre-0015 behaviour exactly — the last link used was
        // what later lessons inherited — while making it durable instead of having
        // to be re-derived from `session_events` on every read.
        if (tutorLink) {
            await this.contracts.update(
                { id: session.contractId },
                {
                    meetingLink: tutorLink,
                    meetingLinkSetAt: new Date(),
                },
            );
        }

        if (bothJoined && session.status !== 'open') {
            session.openedAt = new Date();
            const payload: Record<string, unknown> = { mode: 'virtual', externalLink };
            if (opts.viaStudent) payload.viaStudent = true;
            await this.events.transition(session, 'open', {
                eventType: 'session_opened',
                actorId: opts.actorId,
                payload,
            });
        }
        return { status: session.status, bothJoined, externalLink };
    }

    async virtualClose(teacherId: string, sessionId: string, origin?: string): Promise<SessionDto> {
        const session = await this.mustSession(sessionId);
        if (session.teacherId !== teacherId) throw new ForbiddenException('Not your session');
        if (session.mode !== 'virtual') throw new BadRequestException('Not a virtual session');
        if (session.status !== 'open') throw new BadRequestException('Session is not open');
        session.closedAt = new Date();
        session.durationMinutes = session.openedAt
            ? Math.max(0, Math.round((session.closedAt.getTime() - session.openedAt.getTime()) / 60_000))
            : null;
        await this.events.transition(session, 'closed', {
            eventType: 'session_closed',
            actorId: teacherId,
        });
        return this.buildDto(session, origin);
    }

    // --- edge cases + log ---

    async noAccess(
        teacherId: string,
        sessionId: string,
        dto: NoAccessDto,
        origin?: string,
    ): Promise<SessionDto> {
        const session = await this.mustSession(sessionId);
        if (session.teacherId !== teacherId) throw new ForbiddenException('Not your session');
        if (!['scheduled', 'reminded', 'teacher_arrived'].includes(session.status)) {
            throw new BadRequestException(`Cannot report no-access from status '${session.status}'`);
        }
        // "Nobody was home" pays the tutor part of the lesson from the family's
        // escrow, and a tutor can only know it at the door. Before this it was
        // accepted at any time, so a claim could be made days ahead.
        if (session.status !== 'teacher_arrived') {
            assertCheckinOpen(session.scheduledStart);
        }
        await this.events.transition(session, 'no_access', {
            eventType: 'parent_not_available',
            actorId: teacherId,
            payload: { note: dto.note },
        });
        const contract = await this.contracts.findOne({ where: { id: session.contractId } });
        if (contract) {
            await this.notifications.record({
                userId: contract.parentId,
                template: 'session_no_access',
                payload: { sessionId },
            });
        }
        return this.buildDto(session, origin);
    }

    async submitLog(
        teacherId: string,
        sessionId: string,
        dto: SubmitSessionLogDto,
    ): Promise<SessionLogDto> {
        const session = await this.mustSession(sessionId);
        if (session.teacherId !== teacherId) throw new ForbiddenException('Not your session');
        if (session.status !== 'closed') {
            throw new BadRequestException('A session log can only be submitted after the session closes');
        }
        const log = await this.logs.save(
            this.logs.create({
                sessionId,
                topicsCovered: dto.topicsCovered,
                engagement: dto.engagement,
                homework: dto.homework ?? null,
                parentNotes: dto.parentNotes ?? null,
            }),
        );
        await this.events.transition(session, 'logged', {
            eventType: 'log_submitted',
            actorId: teacherId,
        });
        const contract = await this.contracts.findOne({ where: { id: session.contractId } });
        if (contract) {
            await this.notifications.record({
                userId: contract.parentId,
                template: 'session_log_submitted',
                payload: { sessionId },
            });
        }
        return this.events.toLogDto(log);
    }

    /**
     * Admin cancels a single not-yet-started session (Phase D). Only `scheduled`/
     * `reminded` sessions may be cancelled — a delivered/in-progress/settled session
     * is rejected (its money is in flight). No escrow move here; any funded escrow
     * for the cancelled session stays in the hold (recoverable via admin escrow-refund).
     */
    async adminCancel(
        adminId: string,
        sessionId: string,
        reason?: string,
        origin?: string,
    ): Promise<SessionDto> {
        const session = await this.mustSession(sessionId);
        if (!['scheduled', 'reminded'].includes(session.status)) {
            throw new BadRequestException(`Cannot cancel a session from status '${session.status}'`);
        }
        await this.events.transition(session, 'cancelled', {
            eventType: 'cancelled',
            actorId: adminId,
            payload: reason ? { reason } : undefined,
        });
        const contract = await this.contracts.findOne({ where: { id: session.contractId } });
        if (contract) {
            for (const userId of [contract.parentId, contract.teacherId]) {
                await this.notifications.record({
                    userId,
                    template: 'session_cancelled',
                    payload: { sessionId, by: 'admin' },
                });
            }
        }
        await this.audit.record({
            actorId: adminId,
            action: 'session.cancelled_by_admin',
            entityType: 'sessions',
            entityId: sessionId,
            changes: { reason: reason ?? null },
        });
        return this.buildDto(session, origin);
    }

    /**
     * Give a lesson that was delivered but never written up a way out.
     *
     * `closed` has exactly ONE exit in the state machine and only the tutor can
     * take it — submitting the log. So a tutor who is removed (usually for
     * safeguarding, which is when this happens) leaves the session frozen with no
     * transition available at all, its escrow reserved against it forever: the
     * tutor is never paid and the family never gets it back. `open` is the same
     * story one step earlier.
     *
     * Deliberately an ADMIN action rather than an automatic rule. The check-in
     * proves co-presence, so the delivery is evidenced and only the write-up is
     * missing — but a removed tutor is removed for a reason, and auto-paying them
     * is precisely the case a human should look at. Hence the mandatory note,
     * which is the record of that judgement.
     *
     * `settle` supplies the missing WRITE-UP, not the whole settlement: the
     * session goes to `verified` and the ordinary sweep pays it out after the
     * contract's own auto-release window. That is the smaller intervention, and it
     * leaves the family exactly the window to dispute they would have had if the
     * tutor had filed the log themselves. `refund` cancels the session, which
     * frees the escrow reserved against it — no ledger movement here, because the
     * money becomes surplus and flows back through the paths that already exist.
     */
    async adminResolveStuck(
        adminId: string,
        sessionId: string,
        outcome: StuckSessionOutcome,
        note: string,
        origin?: string,
    ): Promise<SessionDto> {
        const session = await this.mustSession(sessionId);
        if (!(RESOLVABLE_STUCK_STATUSES as readonly string[]).includes(session.status)) {
            throw new BadRequestException(
                `Only a lesson stuck at 'open' or 'closed' can be resolved this way — this one is '${session.status}'.`,
            );
        }
        const payload = { resolvedByAdmin: true, outcome, note, from: session.status };
        const contract = await this.contracts.findOne({ where: { id: session.contractId } });

        if (outcome === 'settle') {
            session.verifiedAt = session.verifiedAt ?? new Date();
            await this.events.transition(session, 'verified', {
                eventType: 'verified',
                actorId: adminId,
                payload,
            });
            if (contract) {
                await this.notifications.recordMany(
                    [contract.parentId, contract.teacherId].map((userId) => ({
                        userId,
                        template: 'session_resolved_no_log' as const,
                        payload: { sessionId },
                    })),
                );
            }
        } else {
            await this.events.transition(session, 'cancelled', {
                eventType: 'cancelled',
                actorId: adminId,
                payload,
            });
            if (contract) {
                await this.notifications.recordMany(
                    [contract.parentId, contract.teacherId].map((userId) => ({
                        userId,
                        template: 'session_cancelled' as const,
                        payload: { sessionId, by: 'admin' },
                    })),
                );
            }
        }

        await this.audit.record({
            actorId: adminId,
            action: 'session.resolved_stuck',
            entityType: 'sessions',
            entityId: sessionId,
            changes: { outcome, note, from: payload.from },
        });
        return this.buildDto(session, origin);
    }

    // --- reads ---

    async getMine(userId: string, role: string, origin?: string): Promise<SessionDto[]> {
        let rows: Session[];
        if (role === 'teacher') {
            rows = await this.sessions.find({ where: { teacherId: userId }, order: { scheduledStart: 'ASC' } });
        } else if (role === 'parent') {
            const contracts = await this.contracts.find({ where: { parentId: userId } });
            if (contracts.length === 0) return [];
            rows = await this.sessions.find({
                where: { contractId: In(contracts.map((c) => c.id)) },
                order: { scheduledStart: 'ASC' },
            });
        } else {
            return [];
        }
        const enriched = await this.enrich(rows);
        return rows.map((r) => this.toDto(r, enriched, origin));
    }

    /** Admin session list (Phase D UI): optional status + contract filters, newest-scheduled first. */
    async listForAdmin(
        filter: { status?: SessionStatus; contractId?: string },
        origin?: string,
    ): Promise<SessionDto[]> {
        const where: FindOptionsWhere<Session> = {};
        if (filter.status) where.status = filter.status;
        if (filter.contractId) where.contractId = filter.contractId;
        const rows = await this.sessions.find({ where, order: { scheduledStart: 'DESC' }, take: 200 });
        const enriched = await this.enrich(rows);
        return rows.map((r) => this.toDto(r, enriched, origin));
    }

    async getById(
        userId: string,
        role: string,
        sessionId: string,
        origin?: string,
    ): Promise<SessionDetailDto> {
        const session = await this.mustSession(sessionId);
        await this.assertParticipant(session, userId, role);
        const [events, log, enriched] = await Promise.all([
            this.sessionEvents.find({ where: { sessionId }, order: { createdAt: 'ASC' } }),
            this.logs.findOne({ where: { sessionId } }),
            this.enrich([session]),
        ]);
        return {
            ...this.toDto(session, enriched, origin),
            events: events.map((e) => this.events.toEventDto(e)),
            log: log ? this.events.toLogDto(log) : null,
        };
    }

    // --- internals ---

    private async openWithToken(
        session: Session,
        dto: ScanDto,
        scanner: { type: 'parent' | 'ward'; userId?: string; wardDeviceId?: string },
        origin?: string,
    ): Promise<SessionDto> {
        if (session.mode !== 'in_person') throw new BadRequestException('Not an in-person session');
        if (session.status !== 'teacher_arrived') {
            throw new BadRequestException('Session is not awaiting a check-in scan');
        }
        await this.consumeToken(session, 'open', dto.nonce, scanner.userId ?? null);
        await this.events.recordEvent(session.id, 'qr_scanned', scanner.userId ?? null, {
            scanner: scanner.type,
            wardDeviceId: scanner.wardDeviceId,
        });
        session.openedAt = new Date();
        session.openLat = dto.lat ?? null;
        session.openLng = dto.lng ?? null;
        await this.events.transition(session, 'open', {
            eventType: 'session_opened',
            actorId: scanner.userId ?? null,
            payload: { scanner: scanner.type, deviceId: dto.deviceId, lat: dto.lat, lng: dto.lng },
        });
        if (scanner.type === 'ward') {
            const contract = await this.contracts.findOne({ where: { id: session.contractId } });
            if (contract) {
                await this.notifications.record({
                    userId: contract.parentId,
                    template: 'ward_opened_session',
                    payload: { sessionId: session.id, wardDeviceId: scanner.wardDeviceId },
                });
            }
        }
        return this.buildDto(session, origin);
    }

    private async mintToken(
        sessionId: string,
        kind: 'open' | 'close',
        generatedBy: string,
    ): Promise<CheckinTokenResponse> {
        const nonce = generateNonce();
        const expiresAt = new Date(Date.now() + this.config.env.CHECKIN_TOKEN_TTL_SECONDS * 1000);
        await this.tokens.save(
            this.tokens.create({
                sessionId,
                kind,
                generatedBy,
                tokenHash: checkinTokenHash(this.secret, sessionId, kind, nonce),
                expiresAt,
            }),
        );
        return { sessionId, kind, nonce, expiresAt: expiresAt.toISOString() };
    }

    private async consumeToken(
        session: Session,
        kind: 'open' | 'close',
        nonce: string,
        consumedBy: string | null,
    ): Promise<void> {
        const token = await this.tokens.findOne({
            where: { sessionId: session.id, kind, consumedAt: IsNull() },
            order: { createdAt: 'DESC' },
        });
        if (!token) throw new BadRequestException('No active check-in code for this session');
        if (token.expiresAt.getTime() < Date.now()) {
            throw new BadRequestException('Check-in code has expired');
        }
        if (!verifyCheckinToken(this.secret, session.id, kind, nonce, token.tokenHash)) {
            throw new UnauthorizedException('Invalid check-in code');
        }
        token.consumedAt = new Date();
        token.consumedBy = consumedBy;
        await this.tokens.save(token);
    }

    private async mustSession(id: string): Promise<Session> {
        const session = await this.sessions.findOne({ where: { id } });
        if (!session) throw new NotFoundException('Session not found');
        return session;
    }

    private async assertContractParent(session: Session, parentId: string): Promise<void> {
        const contract = await this.contracts.findOne({ where: { id: session.contractId } });
        if (!contract || contract.parentId !== parentId) {
            throw new ForbiddenException('Not your ward’s session');
        }
    }

    /** Block opening sessions while the contract is frozen (safeguarding suspension). */
    private async assertContractNotSuspended(session: Session): Promise<void> {
        const contract = await this.contracts.findOne({ where: { id: session.contractId } });
        if (contract?.status === 'suspended') {
            throw new ForbiddenException('This contract is suspended pending a safeguarding review');
        }
    }

    private async assertParticipant(session: Session, userId: string, role: string): Promise<void> {
        if (role === 'teacher' && session.teacherId === userId) return;
        if (role === 'admin' || role === 'super_admin') return;
        if (role === 'parent') {
            await this.assertContractParent(session, userId);
            return;
        }
        throw new ForbiddenException('Not a participant in this session');
    }

    private async buildDto(session: Session, origin?: string): Promise<SessionDto> {
        const enriched = await this.enrich([session]);
        return this.toDto(session, enriched, origin);
    }

    private toDto(
        session: Session,
        enriched: Map<string, SessionNames>,
        origin?: string,
    ): SessionDto {
        const e = enriched.get(session.id);
        return this.events.toSessionDto(session, e?.subjectId ?? '', {
            ...e,
            teacherPhotoUrl:
                teacherPhotoUrl(session.teacherId, e?.teacherPhotoKey ?? null, origin) ?? null,
        });
    }

    /**
     * Batched display-name enrichment for a set of sessions (no N+1): resolves
     * a session line → its covered subjects (contract_subject_topics, per-session
     * model), ward → first name (privacy-minimal), and teacher → full name.
     */
    private async enrich(rows: Session[]): Promise<Map<string, SessionNames>> {
        const out = new Map<string, SessionNames>();
        if (rows.length === 0) return out;

        const csIds = [...new Set(rows.map((r) => r.contractSubjectId))];
        const cs = await this.contractSubjects.find({ where: { id: In(csIds) } });
        // A session line covers 1–3 subjects via topics; fall back to the legacy
        // single subject_id anchor for any pre-migration line.
        const topics = csIds.length
            ? await this.contractSubjectTopics.find({ where: { contractSubjectId: In(csIds) } })
            : [];
        const subjectIdsByCs = new Map<string, string[]>();
        for (const t of topics) {
            subjectIdsByCs.set(t.contractSubjectId, [...(subjectIdsByCs.get(t.contractSubjectId) ?? []), t.subjectId]);
        }
        for (const c of cs) {
            if (!subjectIdsByCs.has(c.id) && c.subjectId) {
                subjectIdsByCs.set(c.id, [c.subjectId]);
            }
        }

        const subjectIds = [...new Set([...subjectIdsByCs.values()].flat())];
        const subjects = subjectIds.length ? await this.subjects.find({ where: { id: In(subjectIds) } }) : [];
        const subjectNameById = new Map(subjects.map((s) => [s.id, s.name]));

        // The session's level (per-session model) — the card headline. Resolve the
        // line's level_id → curriculum level; fall back to the anchor subject's level.
        const levelIdByCs = new Map<string, number>();
        for (const c of cs) if (c.levelId != null) levelIdByCs.set(c.id, c.levelId);
        const subjectLevel = new Map(subjects.map((s) => [s.id, s.levelId]));
        for (const c of cs) {
            if (!levelIdByCs.has(c.id) && c.subjectId) {
                const lvl = subjectLevel.get(c.subjectId);
                if (lvl != null) levelIdByCs.set(c.id, lvl);
            }
        }
        const levelIds = [...new Set(levelIdByCs.values())];
        const levelRows = levelIds.length ? await this.levels.find({ where: { id: In(levelIds) } }) : [];
        const levelById = new Map(levelRows.map((l) => [l.id, l]));

        const wardIds = [...new Set(rows.map((r) => r.wardId))];
        const wards = wardIds.length ? await this.wards.find({ where: { id: In(wardIds) } }) : [];
        const wardFirstNameById = new Map(wards.map((w) => [w.id, firstName(w.fullName)]));

        const teacherIds = [...new Set(rows.map((r) => r.teacherId))];
        const teachers = teacherIds.length ? await this.users.find({ where: { id: In(teacherIds) } }) : [];
        const teacherNameById = new Map(teachers.map((u) => [u.id, u.fullName ?? undefined]));
        // One more batched read beside the names — the APPROVED key only, so a photo
        // still awaiting review can never reach a session card.
        const photos = teacherIds.length
            ? await this.teacherProfiles.find({
                where: { userId: In(teacherIds) },
                // Only the two columns needed — the same row carries the AES-GCM
                // Ghana Card ciphertext and its blind index.
                select: { userId: true, photoKey: true },
            })
            : [];
        const photoKeyById = new Map(photos.map((t) => [t.userId, t.photoKey]));
        const linkBySession = await this.meetingLinks(rows);

        for (const r of rows) {
            const ids = subjectIdsByCs.get(r.contractSubjectId) ?? [];
            const names = ids.map((id) => subjectNameById.get(id)).filter((n): n is string => !!n);
            const levelId = levelIdByCs.get(r.contractSubjectId);
            const level = levelId != null ? levelById.get(levelId) : undefined;
            out.set(r.id, {
                subjectId: ids[0] ?? '',
                subjectName: names[0],
                subjectNames: names,
                levelCode: level?.code,
                levelName: level?.name,
                wardName: wardFirstNameById.get(r.wardId),
                teacherPhotoKey: photoKeyById.get(r.teacherId) ?? null,
                teacherName: teacherNameById.get(r.teacherId),
                externalLink: linkBySession.get(r.id)?.link,
                meetingRoomBy: linkBySession.get(r.id)?.by,
            });
        }
        return out;
    }

    /**
     * Where each virtual session actually happens.
     *
     * The link rides on the `session_opened` event payload — there is no column
     * for it, and `session_event_type` is a fixed Postgres enum, so there is no
     * new event type to add either. A session that has not opened yet inherits the
     * most recent link used on the SAME CONTRACT: recurring lessons reuse one
     * room, so the family can see where to go before the tutor taps join, and the
     * tutor never re-types it.
     *
     * Contract-scoped rather than teacher-scoped on purpose — one shared room per
     * tutor would let two different families meet each other.
     *
     * One query for every contract involved, so a session list stays O(1).
     */
    private async meetingLinks(rows: Session[]): Promise<Map<string, { link?: string; by: MeetingRoomBy }>> {
        const virtual = rows.filter((r) => r.mode === 'virtual');
        const out = new Map<string, { link?: string; by: MeetingRoomBy }>();
        if (virtual.length === 0) return out;

        const contractIds = [...new Set(virtual.map((r) => r.contractId))];

        // A session that has already opened keeps the link its `session_opened`
        // payload recorded: that is what THAT lesson actually used, and a later
        // change to the standing room must not rewrite history.
        const opened = await this.sessionEvents
            .createQueryBuilder('e')
            .innerJoin(Session, 's', 's.id = e.session_id')
            .where('s.contract_id IN (:...contractIds)', { contractIds })
            .andWhere("e.event_type = 'session_opened'")
            .andWhere("e.payload ->> 'externalLink' IS NOT NULL")
            .orderBy('e.created_at', 'DESC')
            .select('e.session_id', 'sessionId')
            .addSelect("e.payload ->> 'externalLink'", 'link')
            .getRawMany<{ sessionId: string; link: string }>();

        const bySession = new Map<string, string>();
        for (const row of opened) {
            if (!bySession.has(row.sessionId)) bySession.set(row.sessionId, row.link);
        }

        const contracts = new Map<string, Contract>();
        for (const c of await this.contracts.find({ where: { id: In(contractIds) } })) contracts.set(c.id, c);

        for (const r of virtual) {
            const c = contracts.get(r.contractId);
            if (!c) continue;
            const by = roomBy(c, this.config.env.MEETING_ROOM_PROVIDER);
            // Nothing is shown once the arrangement has ended or the tutor is
            // suspended — not even the room an earlier lesson used — and nothing
            // that is not a link to an accepted video service, whatever was
            // stored before that rule existed.
            const standing = visibleRoomLink(c);
            const past = bySession.get(r.id);
            const link = standing === undefined ? undefined : past && isAllowedMeetingLink(past) ? past : standing;
            out.set(r.id, { link, by });
        }
        return out;
    }
}

interface SessionNames {
    subjectId: string;
    subjectName?: string;
    subjectNames?: string[];
    levelCode?: string;
    levelName?: string;
    wardName?: string;
    teacherName?: string;
    /** APPROVED photo key only — turned into a URL by toDto, which has the origin. */
    teacherPhotoKey?: string | null;
    externalLink?: string;
    meetingRoomBy?: MeetingRoomBy;
}

/** First whitespace-delimited token of a name, or undefined. */
function firstName(full: string | null | undefined): string | undefined {
    const t = full?.trim().split(/\s+/)[0];
    return t || undefined;
}
