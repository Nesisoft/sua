import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { Session } from '../database/entities';

/**
 * Data-retention enforcement (Phase 8, Act 843). Check-in GPS is a transient
 * co-presence signal, not a stored location — this job scrubs `open_lat/open_lng`
 * from settled sessions once they are older than the retention window, so the
 * coordinates never linger. Runs on a schedule (and on-demand for ops).
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger('Retention');

  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    private readonly config: AppConfigService,
  ) {}

  /** Null the transient GPS on settled sessions past the retention window. */
  async purgeDue(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.config.env.RETENTION_SESSION_GEO_DAYS * 86_400_000);
    const res = await this.sessions
      .createQueryBuilder()
      .update(Session)
      .set({ openLat: null, openLng: null })
      .where(
        'settled_at IS NOT NULL AND settled_at < :cutoff AND (open_lat IS NOT NULL OR open_lng IS NOT NULL)',
        { cutoff },
      )
      .execute();
    const purged = res.affected ?? 0;
    if (purged > 0) {
      this.logger.log(`purged transient GPS from ${purged} settled session(s)`);
    }
    return purged;
  }
}
