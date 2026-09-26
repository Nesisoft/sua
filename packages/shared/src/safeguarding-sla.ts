/**
 * How long a child-safety concern may sit before Sua has failed the child.
 *
 * These are INTERNAL operational targets, not a promise to families. Nothing
 * here appears in `docs/legal/*` and nothing is shown to a parent or a tutor:
 * publishing a response time commits Sua contractually, and that is a decision
 * for the lawyer review, not for code. Breaching one raises an ops alert and
 * nothing else — no automatic suspension, no message to either party.
 *
 * Two clocks per case, because they answer different questions:
 *
 *   * **acknowledge** — has a human taken ownership? Derived from the case
 *     still being unassigned. This is the one that matters at 3am: a welfare
 *     report nobody has opened is indistinguishable from one nobody received.
 *   * **decide** — is there an outcome? Derived from `resolvedAt`.
 *
 * Welfare/safety cases carry a third, middle clock at 24h. It reads the same
 * state as the decision clock and simply gets loud sooner — an allegation about
 * a child that is still open a day later deserves a nudge well before the
 * three-working-day deadline. It is a severity ladder, not a separate state, so
 * it needs no column and no extra thing for an operator to remember to click.
 *
 * WORKING DAYS skip Saturday and Sunday only. Ghana's public holidays move year
 * to year and a stale hardcoded table would silently under- or over-report;
 * being a little strict over a holiday is the safe direction for a child-safety
 * queue, so the calendar is deliberately not modelled.
 */

/** Which clock a breach is on. Ordered by how loud it should be. */
export type SafeguardingSlaStage = 'acknowledge' | 'review' | 'decide';

export interface SafeguardingSlaTargets {
  /** Hours to take ownership of a welfare/safety case. */
  safetyAckHours: number;
  /** Hours before an unresolved welfare/safety case is chased. */
  safetyReviewHours: number;
  /** Working days to record an outcome on a welfare/safety case. */
  safetyDecisionWorkingDays: number;
  /** Hours to take ownership of a conduct case. */
  conductAckHours: number;
  /** Working days to record an outcome on a conduct case. */
  conductDecisionWorkingDays: number;
  /** Hours for a tutor's welfare report to be reviewed (resolved). */
  welfareReportReviewHours: number;
}

/** The shape either queue presents to the SLA check. */
export interface SlaTrackedItem {
  id: string;
  createdAt: Date;
  /** Null while nobody owns it. */
  assignedTo: string | null;
  /** Null while undecided. */
  resolvedAt: Date | null;
  /**
   * `senior_escalation` on a safeguarding case means a welfare or safety
   * allegation, which runs on the tight clocks. A conduct case is `standard`.
   */
  severity: 'standard' | 'senior_escalation';
}

export interface SafeguardingSlaBreach {
  id: string;
  stage: SafeguardingSlaStage;
  /** How long the item has been waiting, in whole hours. */
  ageHours: number;
  /** The target it passed, in whole hours (working days already converted). */
  targetHours: number;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function isWeekend(d: Date): boolean {
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * The deadline `workingDays` after `from`, skipping weekends.
 *
 * Walks whole days rather than multiplying, because "3 working days from
 * Thursday" is Tuesday — an arithmetic shortcut gets that wrong for anything
 * starting late in the week, which is exactly when a queue is most likely to
 * stall.
 */
export function addWorkingDays(from: Date, workingDays: number): Date {
  const out = new Date(from.getTime());
  let remaining = Math.max(0, Math.floor(workingDays));
  while (remaining > 0) {
    out.setTime(out.getTime() + DAY_MS);
    if (!isWeekend(out)) remaining -= 1;
  }
  return out;
}

/**
 * The single most urgent breach on an item, or null.
 *
 * ONE breach per item, deliberately: a case that is both unacknowledged and
 * undecided is one failure, not two, and reporting it twice would make the
 * queue look worse than it is and bury the items with a single real problem.
 * `decide` outranks `review` outranks `acknowledge` — the later the stage, the
 * longer it has already been ignored.
 */
export function safeguardingBreach(
  item: SlaTrackedItem,
  targets: SafeguardingSlaTargets,
  now: Date,
): SafeguardingSlaBreach | null {
  if (item.resolvedAt !== null) return null; // decided; no clock runs

  const safety = item.severity === 'senior_escalation';
  const ageMs = now.getTime() - item.createdAt.getTime();
  const ageHours = Math.floor(ageMs / HOUR_MS);

  const decisionDays = safety
    ? targets.safetyDecisionWorkingDays
    : targets.conductDecisionWorkingDays;
  const decisionDue = addWorkingDays(item.createdAt, decisionDays);
  if (now.getTime() > decisionDue.getTime()) {
    return {
      id: item.id,
      stage: 'decide',
      ageHours,
      targetHours: Math.round((decisionDue.getTime() - item.createdAt.getTime()) / HOUR_MS),
    };
  }

  // The middle clock exists only for welfare/safety.
  if (safety && ageMs > targets.safetyReviewHours * HOUR_MS) {
    return { id: item.id, stage: 'review', ageHours, targetHours: targets.safetyReviewHours };
  }

  const ackHours = safety ? targets.safetyAckHours : targets.conductAckHours;
  if (item.assignedTo === null && ageMs > ackHours * HOUR_MS) {
    return { id: item.id, stage: 'acknowledge', ageHours, targetHours: ackHours };
  }
  return null;
}

/**
 * A tutor's welfare report runs one clock: reviewed within N hours.
 *
 * It has no acknowledge stage because nothing in the product assigns one — the
 * admin surface resolves a report in a single step. Modelling an ownership
 * clock nothing can satisfy would alert forever.
 */
export function welfareReportBreach(
  item: Pick<SlaTrackedItem, 'id' | 'createdAt' | 'resolvedAt'>,
  targets: SafeguardingSlaTargets,
  now: Date,
): SafeguardingSlaBreach | null {
  if (item.resolvedAt !== null) return null;
  const ageMs = now.getTime() - item.createdAt.getTime();
  if (ageMs <= targets.welfareReportReviewHours * HOUR_MS) return null;
  return {
    id: item.id,
    stage: 'review',
    ageHours: Math.floor(ageMs / HOUR_MS),
    targetHours: targets.welfareReportReviewHours,
  };
}
