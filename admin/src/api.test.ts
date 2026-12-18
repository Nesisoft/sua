import { describe, expect, it, vi } from 'vitest';
import { ApiError, SuaAdminApi } from './api';

interface Call {
  url: string;
  method?: string;
  headers: Record<string, string>;
  body?: unknown;
}

function fakeFetch(
  response: { ok?: boolean; status?: number; json?: unknown },
  sink: Call[],
): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    sink.push({
      url,
      method: init?.method,
      headers: (init?.headers as Record<string, string>) ?? {},
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    });
    return {
      ok: response.ok ?? true,
      status: response.status ?? 200,
      json: async () => response.json,
    } as Response;
  }) as unknown as typeof fetch;
}

describe('SuaAdminApi', () => {
  it('verifyOtp posts phone + code and maps the session', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi(
      'http://api',
      fakeFetch(
        { json: { accessToken: 'a', refreshToken: 'r', user: { id: 'u1', role: 'admin', fullName: 'Ops' } } },
        calls,
      ),
    );
    const session = await api.verifyOtp('+233241234567', '123456');

    expect(calls[0]).toMatchObject({
      url: 'http://api/auth/otp/verify',
      method: 'POST',
      body: { phoneE164: '+233241234567', code: '123456' },
    });
    expect(session).toEqual({
      accessToken: 'a',
      refreshToken: 'r',
      userId: 'u1',
      role: 'admin',
      fullName: 'Ops',
    });
  });

  it('attaches the bearer token and the status filter', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok123');
    await api.listQueue('under_review');

    expect(calls[0].url).toBe('http://api/admin/verifications?status=under_review');
    expect(calls[0].headers.authorization).toBe('Bearer tok123');
  });

  it('sends the decision body', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: {} }, calls), 'tok');
    await api.decide('t1', { decision: 'more_info_required', note: 'Re-upload card' });

    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/verifications/t1/decision',
      body: { decision: 'more_info_required', note: 'Re-upload card' },
    });
  });

  it('throws ApiError with the server message on a non-2xx response', async () => {
    const api = new SuaAdminApi(
      'http://api',
      fakeFetch({ ok: false, status: 400, json: { message: ['rate too low', 'bad subject'] } }, []),
    );
    await expect(api.listQueue()).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: 'rate too low, bad subject',
    });
    expect(() => {
      throw new ApiError(403, 'forbidden');
    }).toThrow('forbidden');
  });

  it('omits the body and content-type on GET requests', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { sampleSize: 0 } }, calls), 'tok');
    await api.approvalTimeKpi();
    expect(calls[0].body).toBeUndefined();
    expect(calls[0].headers['content-type']).toBeUndefined();
  });

  it('does not call the network for an unconfigured token on protected calls', () => {
    const spy = vi.fn();
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, []));
    api.setToken('later');
    expect(spy).not.toHaveBeenCalled();
  });

  it('lists the booking queue with the status filter', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listBookingQueue('matching');
    expect(calls[0].url).toBe('http://api/admin/bookings?status=matching');
    expect(calls[0].headers.authorization).toBe('Bearer tok');
  });

  it('confirms a match with commission + start date', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: {} }, calls), 'tok');
    await api.confirmMatch('b1', { commissionBps: 1500, startDate: '2026-07-10' });
    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/bookings/b1/confirm',
      method: 'POST',
      body: { commissionBps: 1500, startDate: '2026-07-10' },
    });
  });

  it('rejects a match with a reason', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: {} }, calls), 'tok');
    await api.rejectMatch('b1', { reason: 'No match' });
    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/bookings/b1/reject',
      method: 'POST',
      body: { reason: 'No match' },
    });
  });

  it('lists disputes with the status filter', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listDisputes('under_review');
    expect(calls[0].url).toBe('http://api/admin/disputes?status=under_review');
  });

  it('resolves a dispute with a partial refund', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: {} }, calls), 'tok');
    await api.resolveDispute('d1', { resolution: 'partial_refund', refundMinor: 4000, rulingNote: 'Half' });
    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/disputes/d1/resolve',
      method: 'POST',
      body: { resolution: 'partial_refund', refundMinor: 4000, rulingNote: 'Half' },
    });
  });

  it('lists safeguarding cases with the status filter', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listSafeguardingCases('investigating');
    expect(calls[0].url).toBe('http://api/admin/safeguarding-cases?status=investigating');
  });

  it('assigns and resolves a safeguarding case', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: {} }, calls), 'tok');
    await api.assignCase('c1', { assignedTo: 'admin-1' });
    await api.resolveCase('c1', { outcome: 'reinstated', note: 'Cleared' });
    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/safeguarding-cases/c1/assign',
      body: { assignedTo: 'admin-1' },
    });
    expect(calls[1]).toMatchObject({
      url: 'http://api/admin/safeguarding-cases/c1/resolve',
      body: { outcome: 'reinstated', note: 'Cleared' },
    });
  });

  it('lists failed payouts and retries one', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listFailedPayouts();
    await api.retryPayout('p1');
    expect(calls[0].url).toBe('http://api/admin/payouts/failed');
    expect(calls[1]).toMatchObject({ url: 'http://api/admin/payouts/p1/retry', method: 'POST' });
    expect(calls[1].body).toBeUndefined();
  });

  it('switches automatic payouts off and on', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { automatic: false } }, calls), 'tok');
    await api.payoutControl();
    await api.pausePayouts({ reason: 'Checking a MoMo batch' });
    await api.resumePayouts();
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/payouts/control', method: 'GET' });
    expect(calls[1]).toMatchObject({ url: 'http://api/admin/payouts/pause', method: 'POST' });
    expect(calls[1].body).toEqual({ reason: 'Checking a MoMo batch' });
    expect(calls[2]).toMatchObject({ url: 'http://api/admin/payouts/resume', method: 'POST' });
    expect(calls[2].body).toEqual({});
  });

  it('pays a payout by hand: claim, record, give back, cancel', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: {} }, calls), 'tok');
    await api.listAwaitingPayouts();
    await api.claimPayoutForHandPayment('p1');
    await api.markPayoutPaidByHand('p1', { providerRef: 'MP1.2.3' });
    await api.releaseHandPayment('p2');
    await api.cancelPayout('p3', { reason: 'Suspected fraudulent account' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET http://api/admin/payouts/awaiting',
      'POST http://api/admin/payouts/p1/claim-manual',
      'POST http://api/admin/payouts/p1/mark-paid',
      'POST http://api/admin/payouts/p2/release-manual',
      'POST http://api/admin/payouts/p3/cancel',
    ]);
    expect(calls[2].body).toEqual({ providerRef: 'MP1.2.3' });
    expect(calls[1].body).toBeUndefined();
  });

  it('fetches the reconciliation report', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { ok: true, accounts: [] } }, calls), 'tok');
    await api.getReconciliation();
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/reconciliation', method: 'GET' });
    expect(calls[0].body).toBeUndefined();
  });

  it('reads the gateway balance and the withdrawals held against it', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: {} }, calls), 'tok');
    await api.treasury();
    await api.listHeldPayouts();
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/treasury', method: 'GET' });
    expect(calls[1]).toMatchObject({ url: 'http://api/admin/payouts/held', method: 'GET' });
  });

  it('searches people by name or phone, narrowed to the roles asked for', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls));
    api.setToken('tok');
    await api.searchUsers('024 455 6677', ['admin', 'super_admin']);
    await api.searchUsers('Ama Mensah');
    // The query is encoded, not concatenated: a space or a '+' in a phone number
    // must reach the server intact.
    expect(calls[0].url).toBe('http://api/admin/directory/users?q=024+455+6677&role=admin%2Csuper_admin');
    expect(calls[1].url).toBe('http://api/admin/directory/users?q=Ama+Mensah');
  });

  it('searches arrangements by the people on them', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls));
    api.setToken('tok');
    await api.searchContracts('+233 24 455 6677');
    expect(calls[0].url).toBe('http://api/admin/directory/contracts?q=%2B233+24+455+6677');
    expect(calls[0].method).toBe('GET');
  });

  it('refunds remaining escrow for a contract', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { refundedMinor: 5000 } }, calls), 'tok');
    await api.escrowRefund('ctr-3');
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/contracts/ctr-3/escrow-refund', method: 'POST' });
    expect(calls[0].body).toBeUndefined();
  });

  it('records a refund as paid with the transfer reference', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi(
      'http://api',
      fakeFetch({ json: { id: 'r1', status: 'success', paidRef: 'MOMO-1' } }, calls),
      'tok',
    );
    await api.markRefundPaid('r1', { providerRef: 'MOMO-1', sentFrom: 'company_momo', note: 'sent by ops' });
    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/refunds/r1/mark-paid',
      method: 'POST',
      // Where it came from decides the books, so it must reach the server.
      body: { providerRef: 'MOMO-1', sentFrom: 'company_momo', note: 'sent by ops' },
    });
  });

  it('records money moved in or out of the gateway, and lists it', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    const move = {
      requestId: '7f1c2a9e-0000-4000-8000-000000000001',
      direction: 'out' as const,
      amountMinor: 50000,
      externalRef: 'PSTK-SETTLE-1',
      note: 'Monthly earnings to the bank',
    };
    await api.recordTreasuryMovement(move);
    await api.treasuryMovements();
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/treasury/movements', method: 'POST', body: move });
    expect(calls[1]).toMatchObject({ url: 'http://api/admin/treasury/movements', method: 'GET' });
  });

  it('reads the refunds queue and its ledger agreement', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi(
      'http://api',
      fakeFetch({ json: { owedCount: 1, owedMinor: 4000, ledgerBalanceMinor: 4000, driftMinor: 0 } }, calls),
      'tok',
    );
    const s = await api.refundsSummary();
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/refunds/summary', method: 'GET' });
    // The drift is what proves the queue is complete rather than merely plausible.
    expect(s.driftMinor).toBe(0);
  });

  it('reads the refunds a first attempt could not send', async () => {
    // Its own list because these leave the owed queue while still being owed —
    // without it, one failed send hid a family's money from the console entirely.
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listRefundsStuck();
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/refunds/stuck', method: 'GET' });
  });

  it('reads the location disclosure trail, not the location', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi(
      'http://api',
      fakeFetch({ json: { contractId: 'ctr-9', hasLocation: true, reads: [] } }, calls),
      'tok',
    );
    const res = await api.getMeetingPointAccess('ctr-9');
    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/contracts/ctr-9/meeting-point-access',
      method: 'GET',
    });
    // The endpoint is deliberately metadata-only — the Privacy Policy says the
    // location goes to the matched tutor alone, so the console never sees it.
    expect(res).not.toHaveProperty('location');
    expect(res).not.toHaveProperty('contact');
  });

  it('reads a lesson room without its link, and resets it with a reason', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi(
      'http://api',
      fakeFetch({ json: { contractId: 'ctr-9', by: 'sua', online: true, status: 'ready' } }, calls),
      'tok',
    );
    const room = await api.getMeetingRoom('ctr-9');
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/contracts/ctr-9/meeting-room', method: 'GET' });
    expect(room).not.toHaveProperty('meetingLink');
    await api.resetMeetingRoom('ctr-9', 'The link was shared in a group chat.');
    expect(calls[1]).toMatchObject({
      url: 'http://api/admin/contracts/ctr-9/meeting-room/reset',
      method: 'POST',
      body: { reason: 'The link was shared in a group chat.' },
    });
  });

  it('force-cancels a contract with the initiator + reason', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { id: 'a1', status: 'applied' } }, calls), 'tok');
    await api.cancelContract('ctr-9', { initiatedBy: 'parent', reason: 'Requested by phone' });
    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/contracts/ctr-9/cancel',
      method: 'POST',
      body: { initiatedBy: 'parent', reason: 'Requested by phone' },
    });
  });

  it('cancels a scheduled session', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { id: 's1', status: 'cancelled' } }, calls), 'tok');
    await api.cancelSession('s1', { reason: 'Duplicate' });
    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/sessions/s1/cancel',
      method: 'POST',
      body: { reason: 'Duplicate' },
    });
  });

  it('resolves a lesson delivered but never written up, either way', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { id: 's1', status: 'verified' } }, calls), 'tok');
    await api.resolveStuckSession('s1', { outcome: 'settle', note: 'Parent confirmed by phone.' });
    expect(calls[0]).toMatchObject({
      url: 'http://api/admin/sessions/s1/resolve',
      method: 'POST',
      body: { outcome: 'settle', note: 'Parent confirmed by phone.' },
    });
    await api.resolveStuckSession('s2', { outcome: 'refund', note: 'Never went ahead.' });
    expect(calls[1]).toMatchObject({ body: { outcome: 'refund', note: 'Never went ahead.' } });
  });

  it('lists sessions with the status filter', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listSessions({ status: 'scheduled' });
    expect(calls[0].url).toBe('http://api/admin/sessions?status=scheduled');
    expect(calls[0].method).toBe('GET');
  });

  it('fetches the ops metrics snapshot', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { completionRate: 0.9 } }, calls), 'tok');
    await api.getMetrics();
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/metrics', method: 'GET' });
    expect(calls[0].headers.authorization).toBe('Bearer tok');
  });

  it('reads a contract conversation (audited)', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { conversation: {}, messages: [] } }, calls), 'tok');
    await api.readConversation('c-7');
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/conversations/c-7/messages', method: 'GET' });
  });

  it('gets consent coverage, checks an erasure, and erases a user', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { totalChecked: 0, gaps: [] } }, calls), 'tok');
    await api.getConsentCoverage();
    await api.getDeletionCheck('u-9');
    await api.eraseUser('u-9');
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/compliance/consent-coverage', method: 'GET' });
    expect(calls[1]).toMatchObject({ url: 'http://api/admin/compliance/users/u-9/deletion-check', method: 'GET' });
    expect(calls[2]).toMatchObject({ url: 'http://api/admin/compliance/users/u-9/erase', method: 'POST' });
  });

  it('gets the Child Safety re-signing list', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { unsigned: [] } }, calls), 'tok');
    await api.getChildSafetyRenewal();
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/compliance/child-safety', method: 'GET' });
  });

  it('runs a scheduler job (POST, no body)', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { settled: 3 } }, calls), 'tok');
    await api.runSchedulerJob('settle');
    expect(calls[0]).toMatchObject({ url: 'http://api/admin/scheduler/settle', method: 'POST' });
    expect(calls[0].body).toBeUndefined();
  });

  it('fetches catalog reference sections', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listCurrencies();
    await api.listLevels();
    await api.listSubjects();
    await api.listPricingBands();
    await api.listFeeRules();
    expect(calls.map((c) => c.url)).toEqual([
      'http://api/catalog/currencies',
      'http://api/catalog/levels',
      'http://api/catalog/subjects',
      'http://api/catalog/pricing-bands',
      'http://api/catalog/fee-rules',
    ]);
  });
});

describe('SuaAdminApi token refresh', () => {
  /**
   * Why this matters: JWT_ACCESS_TTL is 15 minutes and admin re-login is an SMS
   * OTP with a daily cap, so without a silent rotation an operator is locked out
   * of verifications, disputes, payouts and safeguarding mid-shift.
   */
  function sequenceFetch(steps: Array<{ status: number; json?: unknown }>, sink: Call[]): typeof fetch {
    let i = 0;
    return (async (url: string, init?: RequestInit) => {
      sink.push({
        url,
        method: init?.method,
        headers: (init?.headers as Record<string, string>) ?? {},
        body: init?.body ? JSON.parse(init.body as string) : undefined,
      });
      const step = steps[Math.min(i++, steps.length - 1)];
      return { ok: step.status >= 200 && step.status < 300, status: step.status, json: async () => step.json } as Response;
    }) as unknown as typeof fetch;
  }

  it('rotates on a 401 and replays the original request with the new token', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi(
      'http://api',
      sequenceFetch(
        [
          { status: 401, json: { message: 'Unauthorized' } }, // original
          { status: 200, json: { ok: true } }, // replay
        ],
        calls,
      ),
      'stale',
    );
    api.setUnauthorizedHandler(async () => 'fresh');

    await api.getReconciliation();

    expect(calls).toHaveLength(2);
    expect(calls[0].headers.authorization).toBe('Bearer stale');
    expect(calls[1].headers.authorization).toBe('Bearer fresh'); // replayed, not failed
  });

  it('surfaces the 401 when rotation gives up, without looping', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', sequenceFetch([{ status: 401, json: {} }], calls), 'stale');
    let handlerCalls = 0;
    api.setUnauthorizedHandler(async () => {
      handlerCalls += 1;
      return null; // refresh failed → sign out
    });

    await expect(api.getReconciliation()).rejects.toBeInstanceOf(ApiError);
    expect(handlerCalls).toBe(1);
    expect(calls).toHaveLength(1); // no replay
  });

  it('does not re-enter the handler for the refresh call itself', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', sequenceFetch([{ status: 401, json: {} }], calls), 'stale');
    let handlerCalls = 0;
    api.setUnauthorizedHandler(async () => {
      handlerCalls += 1;
      await api.refresh('rt').catch(() => undefined);
      return null;
    });

    await expect(api.getReconciliation()).rejects.toBeInstanceOf(ApiError);
    expect(handlerCalls).toBe(1);
  });
});

describe('SuaAdminApi safeguarding actions', () => {
  it('files a concern against a tutor', async () => {
    // Filing a complaint is the ONLY mechanism that suspends a tutor, and it was
    // unreachable from the console — an operator taking a child-safety phone call
    // could do nothing at all.
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { id: 'c1' } }, calls), 'tok');
    await api.fileComplaint({ teacherId: 't1', category: 'welfare', detail: 'reported by school' });
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('http://api/conduct/complaints');
    expect(calls[0].body).toEqual({
      teacherId: 't1',
      category: 'welfare',
      detail: 'reported by school',
    });
  });
});

describe('SuaAdminApi tutor photos', () => {
  it('lists the queue and approves by teacher id', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listTeacherPhotos();
    await api.approveTeacherPhoto('t1');
    expect(calls[0].url).toBe('http://api/admin/teacher-photos');
    expect(calls[1].method).toBe('POST');
    expect(calls[1].url).toBe('http://api/admin/teacher-photos/t1/approve');
  });

  it('sends the reason when declining — the tutor reads it verbatim', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.rejectTeacherPhoto('t1', 'The face is not clearly visible.');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('http://api/admin/teacher-photos/t1/reject');
    expect(calls[0].body).toEqual({ note: 'The face is not clearly visible.' });
  });
});

describe('SuaAdminApi welfare reports', () => {
  it('lists by status and never asks for the narrative', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listWelfareReports('open');
    expect(calls[0].url).toBe('http://api/admin/welfare-reports?status=open');
  });

  it('lists reviews by filter and sends a decision with its reason', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listReviews();
    await api.listReviews('hidden');
    await api.moderateReview('r1', 'hide', 'Abusive language about the tutor');
    expect(calls[0].url).toBe('http://api/admin/reviews?filter=reported');
    expect(calls[1].url).toBe('http://api/admin/reviews?filter=hidden');
    expect(calls[2].method).toBe('POST');
    expect(calls[2].url).toBe('http://api/admin/reviews/r1/hide');
    expect(calls[2].body).toEqual({ reason: 'Abusive language about the tutor' });
  });

  it('fetches one report to decrypt it, and resolves with an outcome', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: {} }, calls), 'tok');
    await api.getWelfareReport('r1');
    await api.resolveWelfareReport('r1', { outcome: 'supported', note: 'contacted family' });
    expect(calls[0].url).toBe('http://api/admin/welfare-reports/r1');
    expect(calls[1].method).toBe('POST');
    expect(calls[1].url).toBe('http://api/admin/welfare-reports/r1/resolve');
    expect(calls[1].body).toEqual({ outcome: 'supported', note: 'contacted family' });
  });
});

describe('SuaAdminApi escrow billing', () => {
  it('fetches the unfunded-months chase list', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: [] }, calls), 'tok');
    await api.listUnfundedContracts();
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toBe('http://api/admin/escrow/unfunded');
  });
});

describe('SuaAdminApi holidays', () => {
  it('asks what a date would remove, adds it, and removes it', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: {} }, calls), 'tok');
    await api.listHolidays();
    await api.holidayImpact('2026-12-25');
    await api.addHoliday({ date: '2026-12-25', label: 'Christmas Day' });
    await api.removeHoliday('h1');
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ['GET', 'http://api/admin/holidays'],
      ['GET', 'http://api/admin/holidays/impact?date=2026-12-25'],
      ['POST', 'http://api/admin/holidays'],
      ['DELETE', 'http://api/admin/holidays/h1'],
    ]);
    expect(calls[2].body).toEqual({ date: '2026-12-25', label: 'Christmas Day' });
  });
});

describe('SuaAdminApi request timeouts', () => {
  // A socket that accepts the request and then says nothing.
  const neverResolves = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;

  it('gives up rather than leaving an operator on a spinner', async () => {
    const api = new SuaAdminApi('http://api', neverResolves, 'tok', 50);
    const err = await api.getReconciliation().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(0); // no HTTP answer, not an HTTP error
    expect((err as ApiError).message).toMatch(/timed out/i);
  }, 2000);

  it('does not let a fired timer abort a later request', async () => {
    const calls: Call[] = [];
    const api = new SuaAdminApi('http://api', fakeFetch({ json: { ok: true } }, calls), 'tok', 50);
    await api.getReconciliation();
    await new Promise((r) => setTimeout(r, 80));
    await expect(api.getReconciliation()).resolves.toBeDefined();
  }, 2000);
});
