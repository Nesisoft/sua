import {
  addWorkingDays,
  safeguardingBreach,
  welfareReportBreach,
  type SafeguardingSlaTargets,
  type SlaTrackedItem,
} from './safeguarding-sla';

// The approved targets (2026-09). Defaults in env.schema must match these.
const T: SafeguardingSlaTargets = {
  safetyAckHours: 4,
  safetyReviewHours: 24,
  safetyDecisionWorkingDays: 3,
  conductAckHours: 24,
  conductDecisionWorkingDays: 5,
  welfareReportReviewHours: 24,
};

const at = (iso: string) => new Date(iso);
const item = (over: Partial<SlaTrackedItem> = {}): SlaTrackedItem => ({
  id: 'c1',
  createdAt: at('2026-09-07T09:00:00Z'), // a Monday
  assignedTo: null,
  resolvedAt: null,
  severity: 'senior_escalation',
  ...over,
});

describe('addWorkingDays', () => {
  it('skips the weekend', () => {
    // Thursday + 3 working days = Tuesday, NOT Sunday. Multiplying by 24h
    // would land on Sunday, and anything starting late in the week is exactly
    // when a queue stalls — so this is the case the shortcut gets wrong.
    expect(addWorkingDays(at('2026-09-10T09:00:00Z'), 3).toISOString()).toBe(
      '2026-09-15T09:00:00.000Z',
    );
  });

  it('counts plain mid-week days normally', () => {
    expect(addWorkingDays(at('2026-09-07T09:00:00Z'), 3).toISOString()).toBe(
      '2026-09-10T09:00:00.000Z',
    );
  });

  it('treats zero and negative as no wait', () => {
    const from = at('2026-09-07T09:00:00Z');
    expect(addWorkingDays(from, 0).toISOString()).toBe(from.toISOString());
    expect(addWorkingDays(from, -2).toISOString()).toBe(from.toISOString());
  });
});

describe('safeguardingBreach', () => {
  it('says nothing while a case is inside every target', () => {
    expect(safeguardingBreach(item(), T, at('2026-09-07T12:00:00Z'))).toBeNull();
  });

  it('flags a welfare/safety case nobody has taken after 4h', () => {
    const b = safeguardingBreach(item(), T, at('2026-09-07T13:30:00Z'));
    expect(b?.stage).toBe('acknowledge');
    expect(b?.targetHours).toBe(4);
  });

  it('does NOT flag acknowledge once someone owns it', () => {
    const owned = item({ assignedTo: 'admin-1' });
    expect(safeguardingBreach(owned, T, at('2026-09-07T13:30:00Z'))).toBeNull();
  });

  it('chases an owned welfare/safety case still open at 24h', () => {
    const b = safeguardingBreach(item({ assignedTo: 'admin-1' }), T, at('2026-09-08T10:00:00Z'));
    expect(b?.stage).toBe('review');
  });

  it('gives a conduct case the slower clock', () => {
    const conduct = item({ severity: 'standard' });
    // 13h in: past the SAFETY ack target but well inside conduct's 24h.
    expect(safeguardingBreach(conduct, T, at('2026-09-07T22:00:00Z'))).toBeNull();
    expect(safeguardingBreach(conduct, T, at('2026-09-08T10:00:00Z'))?.stage).toBe('acknowledge');
  });

  it('never chases a conduct case at the safety review mark', () => {
    // The middle clock is welfare/safety only — a conduct case owned and open
    // at 24h is on track, and alerting would train operators to ignore it.
    const owned = item({ severity: 'standard', assignedTo: 'admin-1' });
    expect(safeguardingBreach(owned, T, at('2026-09-08T10:00:00Z'))).toBeNull();
  });

  it('escalates to decide once the working-day deadline passes', () => {
    const b = safeguardingBreach(item({ assignedTo: 'a' }), T, at('2026-09-11T10:00:00Z'));
    expect(b?.stage).toBe('decide');
  });

  it('reports ONE breach per case, the latest stage', () => {
    // Unacknowledged AND undecided is one failure, not two. Reporting both
    // would make the queue look worse than it is and bury single-problem items.
    const b = safeguardingBreach(item(), T, at('2026-09-11T10:00:00Z'));
    expect(b?.stage).toBe('decide');
  });

  it('stops every clock once an outcome is recorded', () => {
    const done = item({ resolvedAt: at('2026-09-07T10:00:00Z') });
    expect(safeguardingBreach(done, T, at('2026-10-01T10:00:00Z'))).toBeNull();
  });
});

describe('welfareReportBreach', () => {
  const report = { id: 'w1', createdAt: at('2026-09-07T09:00:00Z'), resolvedAt: null };

  it('is quiet inside 24h', () => {
    expect(welfareReportBreach(report, T, at('2026-09-08T08:00:00Z'))).toBeNull();
  });

  it('flags a report still unreviewed after 24h', () => {
    const b = welfareReportBreach(report, T, at('2026-09-08T10:00:00Z'));
    expect(b?.stage).toBe('review');
    expect(b?.ageHours).toBe(25);
  });

  it('stops once resolved', () => {
    expect(
      welfareReportBreach({ ...report, resolvedAt: at('2026-09-07T10:00:00Z') }, T, at('2026-10-01T00:00:00Z')),
    ).toBeNull();
  });
});
