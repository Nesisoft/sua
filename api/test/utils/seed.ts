import type { DataSource } from 'typeorm';
import { TeacherLevel } from '../../src/database/entities';

/**
 * Seed a tutor's per-level session rate (per-session model, migration 0009) so
 * they are discoverable + bookable for that level. Discovery and createBooking
 * both gate on a priced level, so every e2e that books via HTTP needs one.
 */
export async function seedTeacherLevel(
  ds: DataSource,
  teacherId: string,
  levelId: number,
  hourlyRateMinor: number,
  currency = 'GHS',
): Promise<void> {
  await ds
    .getRepository(TeacherLevel)
    .save(ds.getRepository(TeacherLevel).create({ teacherId, levelId, hourlyRateMinor, currency }));
}
