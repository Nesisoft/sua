/**
 * Teacher discovery / search contracts (Phase 2). Results reuse PublicTeacherDto
 * (teachers.ts), which carries an optional distanceKm when a `near` location is
 * supplied. Full-text/advanced ranking is out of scope here.
 */
import type { TeachingCapability } from './enums';

export type TeacherSort = 'rating' | 'distance' | 'rate_asc' | 'rate_desc';

export interface TeacherSearchQuery {
  subjectId?: string;
  levelId?: number;
  capability?: TeachingCapability;
  minRateMinor?: number;
  maxRateMinor?: number;
  /** Minimum denormalised rating_avg (0–5). */
  minRating?: number;
  /** Coarse geohash5 of the searcher; enables distance filter + sort. */
  near?: string;
  radiusKm?: number;
  q?: string;
  sort?: TeacherSort;
}
