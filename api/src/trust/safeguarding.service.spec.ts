import { SafeguardingService } from './safeguarding.service';

/**
 * Unit tests for the two-tier safeguarding trigger, with repositories mocked so
 * the counting/branching logic is exercised in isolation (no DB).
 */
describe('SafeguardingService.evaluate (unit)', () => {
  const makeService = (
    overrides: {
      openCase?: unknown;
      complaintCount?: number;
      threshold?: number;
      windowDays?: number;
    } = {},
  ) => {
    const cases = {
      findOne: jest.fn().mockResolvedValue(overrides.openCase ?? null),
      create: jest.fn((x: unknown) => x),
      save: jest.fn((x: Record<string, unknown>) => Promise.resolve({ ...x, id: 'case-1' })),
    };
    const complaints = { count: jest.fn().mockResolvedValue(overrides.complaintCount ?? 0) };
    const contracts = {
      update: jest.fn().mockResolvedValue(undefined),
      find: jest.fn().mockResolvedValue([]),
    };
    const users = {
      update: jest.fn().mockResolvedValue(undefined),
      find: jest.fn().mockResolvedValue([{ id: 'admin-1' }]),
    };
    const sessions = { find: jest.fn().mockResolvedValue([]) };
    const settlement = { settleContractCancellation: jest.fn() };
    const sessionEvents = { transition: jest.fn() };
    const scheduling = { generate: jest.fn(), removeUpcoming: jest.fn().mockResolvedValue(0) };
    const notifications = { record: jest.fn(), recordMany: jest.fn() };
    const audit = { record: jest.fn() };
    const rooms = { reconcile: jest.fn().mockResolvedValue('locked') };
    const config = {
      env: {
        SAFEGUARDING_COMPLAINT_THRESHOLD: overrides.threshold ?? 3,
        SAFEGUARDING_COMPLAINT_WINDOW_DAYS: overrides.windowDays ?? 30,
      },
    };
    const service = new SafeguardingService(
      cases as never,
      complaints as never,
      contracts as never,
      users as never,
      sessions as never,
      notifications as never,
      audit as never,
      config as never,
      settlement as never,
      sessionEvents as never,
      scheduling as never,
      rooms as never,
    );
    return {
      service,
      rooms,
      cases,
      complaints,
      contracts,
      users,
      sessions,
      notifications,
      audit,
      settlement,
      sessionEvents,
      scheduling,
    };
  };

  it('does nothing below the complaint threshold', async () => {
    const { service, cases, complaints, users } = makeService({ complaintCount: 2 });
    await service.evaluate('teacher-1', { welfare: false });
    expect(complaints.count).toHaveBeenCalled();
    expect(cases.save).not.toHaveBeenCalled();
    expect(users.update).not.toHaveBeenCalled();
  });

  it('opens a standard case + suspends the user at the threshold (no contract freeze)', async () => {
    const { service, cases, contracts, users } = makeService({ complaintCount: 3 });
    await service.evaluate('teacher-1', { welfare: false });
    expect(cases.create).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: '3_complaints_30d', severity: 'standard', status: 'open' }),
    );
    expect(users.update).toHaveBeenCalledWith({ id: 'teacher-1' }, { status: 'suspended' });
    expect(contracts.update).not.toHaveBeenCalled(); // volume tier must NOT freeze contracts
  });

  it('stops the sessions and tells the families when a tutor is frozen', async () => {
    // The gap this closes: freezing the CONTRACT alone left every future session
    // in place, so reminders kept firing and families kept expecting a tutor who
    // would be refused at check-in — and nobody ever told them.
    const { service, contracts, sessions, sessionEvents, notifications, scheduling } = makeService();
    contracts.find.mockResolvedValue([
      { id: 'contract-1', parentId: 'parent-1', teacherId: 'teacher-1', status: 'active' },
    ]);
    // What is left after the upcoming lessons are removed: one whose start has
    // already passed, which is history and is cancelled rather than removed.
    sessions.find.mockResolvedValue([{ id: 'session-1', contractId: 'contract-1' }]);

    await service.evaluate('teacher-1', { welfare: true });

    // Upcoming lessons come OFF the timetable (not cancelled), so reinstatement
    // can put them back — a cancelled row blocks its slot from regeneration.
    expect(scheduling.removeUpcoming).toHaveBeenCalledWith('contract-1');
    expect(sessionEvents.transition).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'session-1' }),
      'cancelled',
      expect.anything(),
    );
    expect(notifications.record).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'parent-1', template: 'sessions_paused_safeguarding' }),
    );
  });

  it('closes the lesson room the moment a tutor is frozen, and reopens it on reinstatement', async () => {
    // A room Sua created (Google setting) must not stay open for a tutor under
    // a safeguarding review. The room service decides what to do from the
    // contract's NEW status, so it has to be asked after the status changes.
    const frozen = makeService();
    frozen.contracts.find.mockResolvedValue([
      { id: 'contract-1', parentId: 'parent-1', teacherId: 'teacher-1', status: 'active' },
    ]);
    await frozen.service.evaluate('teacher-1', { welfare: true });
    expect(frozen.rooms.reconcile).toHaveBeenCalledWith('contract-1');
    expect(frozen.contracts.update.mock.invocationCallOrder[0]).toBeLessThan(
      frozen.rooms.reconcile.mock.invocationCallOrder[0],
    );

    const restored = makeService({
      openCase: {
        id: 'case-1', teacherId: 'teacher-1', status: 'open', trigger: 'welfare_report',
        severity: 'senior_escalation', outcome: null, assignedTo: null, createdAt: new Date(), resolvedAt: null,
      },
    });
    restored.contracts.find.mockResolvedValueOnce([{ id: 'k-1', trialEndsOn: null, status: 'suspended' }]);
    await restored.service.resolve('admin-1', 'case-1', { outcome: 'reinstated' });
    expect(restored.rooms.reconcile).toHaveBeenCalledWith('k-1');
  });

  it('holds the money at freeze time — the case may still be dismissed', async () => {
    const { service, contracts, settlement } = makeService();
    contracts.find.mockResolvedValue([
      { id: 'contract-1', parentId: 'parent-1', teacherId: 'teacher-1', status: 'active' },
    ]);
    await service.evaluate('teacher-1', { welfare: true });
    // Refunding now then reinstating would be far messier than holding.
    expect(settlement.settleContractCancellation).not.toHaveBeenCalled();
  });

  it('escalates + freezes contracts on a welfare complaint', async () => {
    const { service, cases, contracts, users } = makeService({ complaintCount: 0 });
    contracts.find.mockResolvedValue([
      { id: 'contract-1', parentId: 'parent-1', teacherId: 'teacher-1', status: 'active' },
    ]);
    await service.evaluate('teacher-1', { welfare: true });
    expect(cases.create).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: 'welfare_report', severity: 'senior_escalation' }),
    );
    expect(users.update).toHaveBeenCalledWith({ id: 'teacher-1' }, { status: 'suspended' });
    expect(contracts.update).toHaveBeenCalled(); // welfare tier freezes trial/active contracts
  });

  it('does not open a duplicate case when one is already open (volume tier)', async () => {
    const { service, cases, users } = makeService({
      complaintCount: 5,
      openCase: { id: 'c', severity: 'standard', status: 'open' },
    });
    await service.evaluate('teacher-1', { welfare: false });
    expect(cases.save).not.toHaveBeenCalled();
    expect(users.update).not.toHaveBeenCalled();
  });

  it('escalates an existing volume case on welfare, preserving the original trigger + auditing', async () => {
    const { service, cases, audit } = makeService({
      openCase: { id: 'case-1', trigger: '3_complaints_30d', severity: 'standard', status: 'open' },
    });
    await service.evaluate('teacher-1', { welfare: true });
    // saved with escalated severity but the original trigger is preserved as evidence
    expect(cases.save).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'senior_escalation', trigger: '3_complaints_30d' }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'safeguarding.escalated' }),
    );
  });

  it('reinstatement restores a still-in-trial contract to trial, not active', async () => {
    const { service, contracts, users } = makeService({
      openCase: {
        id: 'case-1',
        teacherId: 'teacher-1',
        status: 'open',
        trigger: 'welfare_report',
        severity: 'senior_escalation',
        outcome: null,
        assignedTo: null,
        createdAt: new Date(),
        resolvedAt: null,
      },
    });
    const future = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    contracts.find.mockResolvedValueOnce([
      { id: 'k-trial', trialEndsOn: future, status: 'suspended' },
      { id: 'k-active', trialEndsOn: '2000-01-01', status: 'suspended' },
    ]);
    await service.resolve('admin-1', 'case-1', { outcome: 'reinstated' });
    expect(users.update).toHaveBeenCalledWith({ id: 'teacher-1' }, { status: 'active' });
    expect(contracts.update).toHaveBeenCalledWith({ id: 'k-trial' }, { status: 'trial' });
    expect(contracts.update).toHaveBeenCalledWith({ id: 'k-active' }, { status: 'active' });
  });
});
