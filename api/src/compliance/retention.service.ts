import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { Dispute, DisputeEvidence, Session, SessionEvent } from '../database/entities';

/** What one retention sweep scrubbed, per place the coordinates are held. */
export interface RetentionReport {
  sessions: number;
  events: number;
  disputeEvidence: number;
}

/** Dispute states in which the evidence is no longer being argued over. */
const CLOSED_DISPUTE_STATUSES = ['resolved', 'withdrawn'];

/**
 * Data-retention enforcement (Act 843). Check-in GPS is a transient co-presence
 * signal, not a stored location, and the Privacy Policy promises plainly that it
 * is "deleted automatically after 90 days" — with no exceptions attached.
 *
 * Keeping that promise means finding every copy. A check-in writes the fix in
 * THREE places, and until now only the first was ever scrubbed:
 *
 *  1. `sessions.open_lat/open_lng`
 *  2. `session_events.payload.lat/lng` — written on the same transition
 *  3. `dispute_evidence.snapshot` — a copy of both, taken when a dispute opens
 *
 * The clock runs from when the lesson was scheduled, not from when it was paid
 * for: a lesson that was cancelled, expired or ended in `no_access` never
 * settles, so filtering on an accounting state left most sessions holding their
 * coordinates indefinitely.
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger('Retention');

  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(SessionEvent) private readonly events: Repository<SessionEvent>,
    @InjectRepository(DisputeEvidence) private readonly evidence: Repository<DisputeEvidence>,
    @InjectRepository(Dispute) private readonly disputes: Repository<Dispute>,
    private readonly config: AppConfigService,
  ) {}

  /** Drop the transient check-in GPS everywhere it is held, past the window. */
  async purgeDue(now: Date = new Date()): Promise<RetentionReport> {
    const cutoff = new Date(now.getTime() - this.config.env.RETENTION_SESSION_GEO_DAYS * 86_400_000);
    const report: RetentionReport = {
      sessions: await this.purgeSessions(cutoff),
      events: await this.purgeEvents(cutoff),
      disputeEvidence: await this.purgeDisputeEvidence(cutoff),
    };
    if (report.sessions + report.events + report.disputeEvidence > 0) {
      this.logger.log(
        `purged check-in GPS — sessions=${report.sessions} events=${report.events} evidence=${report.disputeEvidence}`,
      );
    }
    return report;
  }

  private async purgeSessions(cutoff: Date): Promise<number> {
    const res = await this.sessions
      .createQueryBuilder()
      .update(Session)
      .set({ openLat: null, openLng: null })
      .where('scheduled_start < :cutoff AND (open_lat IS NOT NULL OR open_lng IS NOT NULL)', {
        cutoff,
      })
      .execute();
    return res.affected ?? 0;
  }

  /**
   * `jsonb - key` removes the key outright rather than nulling it, so the
   * coordinates leave the row instead of lingering as `"lat": null`.
   */
  private async purgeEvents(cutoff: Date): Promise<number> {
    const res = await this.events
      .createQueryBuilder()
      .update(SessionEvent)
      .set({ payload: () => `payload - 'lat' - 'lng'` })
      .where(`created_at < :cutoff AND (payload ? 'lat' OR payload ? 'lng')`, { cutoff })
      .execute();
    return res.affected ?? 0;
  }

  /**
   * The third copy, taken when a dispute opened.
   *
   * A live dispute is arguing about exactly these coordinates, so its evidence
   * is left alone however old it is — an open dispute past the window is an ops
   * failure, not a retention case. Once it is resolved or withdrawn the promise
   * applies as it does anywhere else; the ruling and its ledger entry are what
   * the decision rests on from then on.
   *
   * Done in TypeScript rather than as a jsonb expression: the snapshot nests
   * coordinates inside an events array, and a subtly wrong SQL expression on an
   * irreversible scrub is a far worse failure than a slower loop over what is,
   * by nature, a small number of rows.
   */
  private async purgeDisputeEvidence(cutoff: Date): Promise<number> {
    const closed = await this.disputes.find({
      where: { status: In(CLOSED_DISPUTE_STATUSES) },
      select: { id: true },
    });
    if (closed.length === 0) return 0;

    const rows = await this.evidence.find({
      where: {
        disputeId: In(closed.map((d) => d.id)),
        evidenceType: 'checkin',
        createdAt: LessThan(cutoff),
      },
    });

    let purged = 0;
    for (const row of rows) {
      const scrubbed = stripCoordinates(row.snapshot);
      if (!scrubbed) continue;
      row.snapshot = scrubbed;
      await this.evidence.save(row);
      purged += 1;
    }
    return purged;
  }
}

/**
 * A check-in snapshot with every coordinate removed, or null when it held none
 * (so an already-clean row is not rewritten on every sweep).
 */
export function stripCoordinates(
  snapshot: Record<string, unknown>,
): Record<string, unknown> | null {
  let changed = false;
  const out: Record<string, unknown> = { ...snapshot };

  for (const key of ['openLat', 'openLng']) {
    if (key in out) {
      delete out[key];
      changed = true;
    }
  }

  if (Array.isArray(out.events)) {
    out.events = out.events.map((event) => {
      if (!event || typeof event !== 'object') return event;
      const e = event as Record<string, unknown>;
      const payload = e.payload;
      if (!payload || typeof payload !== 'object') return event;
      const p = { ...(payload as Record<string, unknown>) };
      let touched = false;
      for (const key of ['lat', 'lng']) {
        if (key in p) {
          delete p[key];
          touched = true;
        }
      }
      if (!touched) return event;
      changed = true;
      return { ...e, payload: p };
    });
  }

  return changed ? out : null;
}
