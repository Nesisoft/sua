import type {
  AccountDeletionCheckDto,
  AdminReviewDto,
  AdminReviewFilter,
  ReviewModerationAction,
  AdminPayoutDto,
  CancelPayoutRequest,
  MarkPayoutPaidRequest,
  PausePayoutsRequest,
  PayoutControlDto,
  ResumePayoutsRequest,
  MarkRefundPaidRequest,
  RefundDto,
  RefundsSummaryDto,
  TreasuryMovementDto,
  TreasuryPositionDto,
  RecordTreasuryMovementRequest,
  MeetingPointAuditDto,
  MeetingRoomStatusDto,
  AdminBookingQueueItemDto,
  AdminCancelContractRequest,
  AdminCancelSessionRequest,
  ApprovalTimeKpiDto,
  BookingDetailDto,
  BookingStatus,
  ConfirmMatchRequest,
  ContractAmendmentDto,
  SessionDto,
  AssignCaseRequest,
  ConductComplaintDto,
  ChildSafetyRenewalReportDto,
  ConsentCoverageDto,
  CreateComplaintRequest,
  CreateCurrencyRequest,
  CreateFeeRuleRequest,
  CreateLevelRequest,
  CreatePricingBandRequest,
  CreateSubjectRequest,
  UpdateCurrencyRequest,
  UpdateFeeRuleRequest,
  UpdateLevelRequest,
  UpdatePricingBandRequest,
  UpdateSubjectRequest,
  DirectoryContractDto,
  DirectoryUserDto,
  DisputeDetailDto,
  DisputeDto,
  DisputeStatus,
  EraseUserResponse,
  BadgeType,
  GrantBadgeRequest,
  LogReferenceContactRequest,
  MessagesResponse,
  OpsMetricsDto,
  PaymentDto,
  PaymentStatus,
  PayoutDto,
  ReconciliationReportDto,
  ReconcilePaymentResponse,
  ResolveDisputeRequest,
  ResolveSafeguardingRequest,
  ReviewDocumentRequest,
  SafeguardingCaseDetailDto,
  SafeguardingCaseDto,
  SafeguardingStatus,
  StuckSessionOutcome,
  SessionStatus,
  TeacherBadgeDto,
  TeacherDocumentDto,
  TeacherReferenceDto,
  TeacherVerifStatus,
  VerificationDecisionRequest,
  VerificationDetailDto,
  UnfundedContractDto,
  VerificationQueueItemDto,
  WelfareReportDetailDto,
  TeacherPhotoQueueItemDto,
  WelfareReportDto,
  WelfareReportStatus,
  ResolveWelfareReportRequest,
  RevokeBadgeRequest,
  SchedulerJob,
  UserRole,
  CreateHolidayRequest,
  HolidayAddedDto,
  HolidayDto,
  HolidayImpactDto,
  HolidayRemovedDto,
} from '@sua/shared';
export type { SchedulerJob };

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  userId: string;
  role: string;
  fullName: string | null;
}

// --- catalog reference (public read endpoints; shapes mirror the ORM entities) ---
export interface CatalogCurrency {
  code: string;
  name: string;
  symbol: string;
  minorUnit: number;
  isActive: boolean;
}
export interface CatalogLevel {
  id: number;
  code: string;
  name: string;
  examContext: string | null;
  sortOrder: number;
  isActive: boolean;
}
export interface CatalogSubject {
  id: string;
  name: string;
  levelId: number;
  isActive: boolean;
}
export interface CatalogPricingBand {
  id: string;
  levelId: number;
  currency: string;
  minRateMinor: number;
  maxRateMinor: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}
export interface CatalogFeeRule {
  id: string;
  currency: string;
  bookingFeeMinMinor: number;
  bookingFeeMaxMinor: number;
  bookingFeePctBps: number;
  commissionBps: number;
  ward2DiscountBps: number;
  ward3plusDiscountBps: number;
  noAccessFeeBps: number;
  trialDays: number;
  minContractMonths: number;
  escrowAutoreleaseHours: number;
  disputeWindowHours: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

interface VerifyOtpResponse {
  accessToken: string;
  refreshToken: string;
  user: { id: string; role: string; fullName: string | null };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Thin, fully-typed client for the Sua admin endpoints. */
/**
 * Hard deadline for any single request. Without it a half-open socket leaves an
 * operator staring at a spinner with no way to tell whether the action landed —
 * which on this console can mean a refund or a suspension.
 */
const REQUEST_TIMEOUT_MS = 20_000;

/** `status: 0` — the request never got an answer, so it is not an HTTP failure. */
function timeoutError(): ApiError {
  return new ApiError(0, 'The request timed out. Check your connection and try again.');
}

export class SuaAdminApi {
  private token?: string;
  private onUnauthorized?: () => Promise<string | null>;

  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch.bind(globalThis),
    token?: string,
    private readonly timeoutMs: number = REQUEST_TIMEOUT_MS,
  ) {
    this.token = token;
  }

  setToken(token?: string): void {
    this.token = token;
  }

  /**
   * Register a callback that rotates the access token on a 401 (returns the new
   * token, or null to give up and sign out).
   *
   * Without this an operator is hard-locked out mid-shift: JWT_ACCESS_TTL is 15
   * minutes and re-login is an SMS OTP capped per day, so verifications,
   * disputes, payouts and safeguarding all become unreachable after a couple of
   * hours of work.
   */
  setUnauthorizedHandler(handler?: () => Promise<string | null>): void {
    this.onUnauthorized = handler;
  }

  private async request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (this.token) {
      headers.authorization = `Bearer ${this.token}`;
    }
    // abort() frees the socket; the raced rejection settles our promise even if
    // the fetch implementation ignores the signal.
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(timeoutError());
      }, this.timeoutMs);
    });

    try {
      const call = this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      call.catch(() => undefined); // the race loser must not go unhandled
      const res = await Promise.race([call, deadline]);

      if (res.status === 401 && retry && this.onUnauthorized) {
        const refreshed = await this.onUnauthorized();
        if (refreshed) {
          this.token = refreshed;
          return this.request<T>(method, path, body, false);
        }
      }
      if (!res.ok) {
        throw new ApiError(res.status, await extractError(res));
      }
      if (res.status === 204) {
        return undefined as T;
      }
      return (await res.json()) as T;
    } catch (err) {
      if (controller.signal.aborted) throw timeoutError();
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Rotate the token pair. `retry: false` is load-bearing — this is the call the
   * 401 handler itself makes, so allowing a re-entry would loop.
   */
  refresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
    return this.request('POST', '/auth/refresh', { refreshToken }, false);
  }

  // --- auth ---
  requestOtp(phoneE164: string): Promise<unknown> {
    return this.request('POST', '/auth/otp/request', { phoneE164 });
  }

  /**
   * `app: 'admin'` tells the server this is the operations console, so it
   * refuses a parent's or tutor's number here instead of issuing a valid session
   * for a UI whose every call would 403. (The client-side role check in Login.tsx
   * stays as defence in depth.)
   */
  async verifyOtp(phoneE164: string, code: string): Promise<AuthSession> {
    const res = await this.request<VerifyOtpResponse>('POST', '/auth/otp/verify', {
      phoneE164,
      code,
      app: 'admin',
    });
    return {
      accessToken: res.accessToken,
      refreshToken: res.refreshToken,
      userId: res.user.id,
      role: res.user.role,
      fullName: res.user.fullName,
    };
  }

  // --- verification ---
  listQueue(status?: TeacherVerifStatus): Promise<VerificationQueueItemDto[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request('GET', `/admin/verifications${qs}`);
  }

  getDetail(teacherId: string): Promise<VerificationDetailDto> {
    return this.request('GET', `/admin/verifications/${teacherId}`);
  }

  claim(teacherId: string): Promise<VerificationDetailDto> {
    return this.request('POST', `/admin/verifications/${teacherId}/claim`);
  }

  reviewDocument(
    teacherId: string,
    documentId: string,
    body: ReviewDocumentRequest,
  ): Promise<TeacherDocumentDto> {
    return this.request(
      'POST',
      `/admin/verifications/${teacherId}/documents/${documentId}/review`,
      body,
    );
  }

  logReferenceContact(
    teacherId: string,
    referenceId: string,
    body: LogReferenceContactRequest,
  ): Promise<TeacherReferenceDto> {
    return this.request(
      'POST',
      `/admin/verifications/${teacherId}/references/${referenceId}/contact`,
      body,
    );
  }

  /** Undo a rejection — back to `under_review` so the normal decision flow applies. */
  reopen(teacherId: string, note: string): Promise<VerificationDetailDto> {
    return this.request('POST', `/admin/verifications/${teacherId}/reopen`, { note });
  }

  decide(teacherId: string, body: VerificationDecisionRequest): Promise<VerificationDetailDto> {
    return this.request('POST', `/admin/verifications/${teacherId}/decision`, body);
  }

  grantBadge(teacherId: string, body: GrantBadgeRequest): Promise<TeacherBadgeDto[]> {
    return this.request('POST', `/admin/verifications/${teacherId}/badges`, body);
  }

  revokeBadge(
    teacherId: string,
    badge: BadgeType,
    body: RevokeBadgeRequest,
  ): Promise<TeacherBadgeDto[]> {
    return this.request('POST', `/admin/verifications/${teacherId}/badges/${badge}/revoke`, body);
  }

  approvalTimeKpi(): Promise<ApprovalTimeKpiDto> {
    return this.request('GET', '/admin/verifications/kpi/approval-time');
  }

  // --- booking match ---
  listBookingQueue(status?: BookingStatus): Promise<AdminBookingQueueItemDto[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request('GET', `/admin/bookings${qs}`);
  }

  getBookingDetail(bookingId: string): Promise<BookingDetailDto> {
    return this.request('GET', `/admin/bookings/${bookingId}`);
  }

  confirmMatch(bookingId: string, body: ConfirmMatchRequest): Promise<BookingDetailDto> {
    return this.request('POST', `/admin/bookings/${bookingId}/confirm`, body);
  }

  rejectMatch(bookingId: string, body: { reason?: string }): Promise<BookingDetailDto> {
    return this.request('POST', `/admin/bookings/${bookingId}/reject`, body);
  }

  // --- disputes ---
  listDisputes(status?: DisputeStatus): Promise<DisputeDto[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request('GET', `/admin/disputes${qs}`);
  }

  getDispute(disputeId: string): Promise<DisputeDetailDto> {
    return this.request('GET', `/admin/disputes/${disputeId}`);
  }

  resolveDispute(disputeId: string, body: ResolveDisputeRequest): Promise<DisputeDetailDto> {
    return this.request('POST', `/admin/disputes/${disputeId}/resolve`, body);
  }

  // --- safeguarding ---
  listSafeguardingCases(status?: SafeguardingStatus): Promise<SafeguardingCaseDto[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request('GET', `/admin/safeguarding-cases${qs}`);
  }

  getSafeguardingCase(caseId: string): Promise<SafeguardingCaseDetailDto> {
    return this.request('GET', `/admin/safeguarding-cases/${caseId}`);
  }

  assignCase(caseId: string, body: AssignCaseRequest): Promise<SafeguardingCaseDto> {
    return this.request('POST', `/admin/safeguarding-cases/${caseId}/assign`, body);
  }

  resolveCase(caseId: string, body: ResolveSafeguardingRequest): Promise<SafeguardingCaseDto> {
    return this.request('POST', `/admin/safeguarding-cases/${caseId}/resolve`, body);
  }

  /**
   * Log a conduct/welfare concern against a tutor — the ONLY mechanism that
   * suspends one. A welfare or safety category takes the tutor offline
   * immediately and freezes their contracts; conduct counts toward the
   * three-in-thirty-days auto-pause.
   */
  fileComplaint(body: CreateComplaintRequest): Promise<ConductComplaintDto> {
    return this.request('POST', '/conduct/complaints', body);
  }

  /**
   * Every conduct complaint, or one tutor's. Unfiltered matters: a complaint
   * below the auto-pause threshold is otherwise recorded and seen by nobody.
   */
  listComplaints(teacherId?: string): Promise<ConductComplaintDto[]> {
    const qs = teacherId ? `?teacherId=${encodeURIComponent(teacherId)}` : '';
    return this.request('GET', `/admin/complaints${qs}`);
  }

  // --- tutor profile photos (checked before any family sees one) ---
  listTeacherPhotos(): Promise<TeacherPhotoQueueItemDto[]> {
    return this.request('GET', '/admin/teacher-photos');
  }

  /** The photo goes live to families; any photo it replaces is deleted. */
  approveTeacherPhoto(teacherId: string): Promise<TeacherPhotoQueueItemDto[]> {
    return this.request('POST', `/admin/teacher-photos/${teacherId}/approve`);
  }

  /** Declines it. The tutor's already-approved photo, if any, is left as it was. */
  rejectTeacherPhoto(teacherId: string, note: string): Promise<TeacherPhotoQueueItemDto[]> {
    return this.request('POST', `/admin/teacher-photos/${teacherId}/reject`, { note });
  }

  // --- reviews (reported, taken down, or all) ---
  listReviews(filter: AdminReviewFilter = 'reported'): Promise<AdminReviewDto[]> {
    return this.request('GET', `/admin/reviews?filter=${filter}`);
  }

  /** keep = leave it up and close its reports; hide = take it down; unhide = put it back. */
  moderateReview(id: string, action: ReviewModerationAction, reason: string): Promise<AdminReviewDto> {
    return this.request('POST', `/admin/reviews/${id}/${action}`, { reason });
  }

  // --- welfare reports (a concern about a child or household) ---
  listWelfareReports(status?: WelfareReportStatus): Promise<WelfareReportDto[]> {
    return this.request('GET', `/admin/welfare-reports${status ? `?status=${status}` : ''}`);
  }

  /** The only place the narrative is decrypted — need-to-know. */
  getWelfareReport(id: string): Promise<WelfareReportDetailDto> {
    return this.request('GET', `/admin/welfare-reports/${id}`);
  }

  resolveWelfareReport(id: string, body: ResolveWelfareReportRequest): Promise<WelfareReportDto> {
    return this.request('POST', `/admin/welfare-reports/${id}/resolve`, body);
  }

  /** Live contracts whose current month has not been paid for — the chase list. */
  listUnfundedContracts(): Promise<UnfundedContractDto[]> {
    return this.request('GET', '/admin/escrow/unfunded');
  }

  // --- payouts (failed-payout fallback queue) ---
  listFailedPayouts(): Promise<AdminPayoutDto[]> {
    return this.request('GET', '/admin/payouts/failed');
  }

  retryPayout(payoutId: string): Promise<PayoutDto> {
    return this.request('POST', `/admin/payouts/${payoutId}/retry`);
  }

  // --- automatic payouts on/off, and paying by hand ---
  /** Whether withdrawals are sent automatically, and who last changed that. */
  payoutControl(): Promise<PayoutControlDto> {
    return this.request('GET', '/admin/payouts/control');
  }
  /** Stop sending automatically. Requests still queue; money already moving is still recorded. */
  pausePayouts(body: PausePayoutsRequest): Promise<PayoutControlDto> {
    return this.request('POST', '/admin/payouts/pause', body);
  }
  resumePayouts(body: ResumePayoutsRequest = {}): Promise<PayoutControlDto> {
    return this.request('POST', '/admin/payouts/resume', body);
  }
  /** Withdrawals waiting for a person: queued while off, or claimed to pay by hand. */
  listAwaitingPayouts(): Promise<AdminPayoutDto[]> {
    return this.request('GET', '/admin/payouts/awaiting');
  }
  /** Step 1 of a hand payment — refused if the gateway may still be sending it. */
  claimPayoutForHandPayment(payoutId: string): Promise<AdminPayoutDto> {
    return this.request('POST', `/admin/payouts/${payoutId}/claim-manual`);
  }
  /** Step 3 — record the MoMo transaction id of the money sent by hand. */
  markPayoutPaidByHand(payoutId: string, body: MarkPayoutPaidRequest): Promise<AdminPayoutDto> {
    return this.request('POST', `/admin/payouts/${payoutId}/mark-paid`, body);
  }
  releaseHandPayment(payoutId: string): Promise<AdminPayoutDto> {
    return this.request('POST', `/admin/payouts/${payoutId}/release-manual`);
  }
  /** Don't pay: the money returns to the tutor's balance. The reason stays internal. */
  cancelPayout(payoutId: string, body: CancelPayoutRequest): Promise<AdminPayoutDto> {
    return this.request('POST', `/admin/payouts/${payoutId}/cancel`, body);
  }

  // --- reconciliation & money ops ---
  getReconciliation(): Promise<ReconciliationReportDto> {
    return this.request('GET', '/admin/reconciliation');
  }

  escrowRefund(contractId: string): Promise<{ refundedMinor: number }> {
    return this.request('POST', `/admin/contracts/${contractId}/escrow-refund`);
  }

  /**
   * Who had this family's location, and from when — the answer the Privacy
   * Policy (§3a) promises Sua can give.
   *
   * Metadata only: no coordinates, no phone number. The policy says the
   * location goes to the matched tutor alone, so showing it in the console
   * would make the published text untrue.
   */
  getMeetingPointAccess(contractId: string): Promise<MeetingPointAuditDto> {
    return this.request('GET', `/admin/contracts/${contractId}/meeting-point-access`);
  }

  /**
   * The arrangement's lesson room: who provides it and whether it works.
   * Never the link — an open Google Meet room admits anyone who has it.
   */
  getMeetingRoom(contractId: string): Promise<MeetingRoomStatusDto> {
    return this.request('GET', `/admin/contracts/${contractId}/meeting-room`);
  }

  /** A new room (Google setting) or a cleared tutor link. The reason is recorded. */
  resetMeetingRoom(contractId: string, reason: string): Promise<MeetingRoomStatusDto> {
    return this.request('POST', `/admin/contracts/${contractId}/meeting-room/reset`, { reason });
  }

  // --- refunds owed to parents ---
  /** The ops worklist: refunds credited to `refund_clearing` and not yet sent. */
  listRefundsOwed(): Promise<RefundDto[]> {
    return this.request('GET', '/admin/refunds');
  }
  listRefundsPaid(): Promise<RefundDto[]> {
    return this.request('GET', '/admin/refunds/paid');
  }
  /**
   * Refunds a first attempt could not send. Still owed, still backed by cash —
   * they need the family chased for a working number, not another transfer.
   */
  listRefundsStuck(): Promise<RefundDto[]> {
    return this.request('GET', '/admin/refunds/stuck');
  }
  /**
   * Sua's cash position at the payment gateway — what it holds vs what the books
   * say should be there. Payouts are transfers drawn from that balance.
   */
  treasury(): Promise<TreasuryPositionDto> {
    return this.request('GET', '/admin/treasury');
  }

  /** Money Sua itself moved in or out of the gateway — its earnings out, a top-up in. */
  recordTreasuryMovement(body: RecordTreasuryMovementRequest): Promise<TreasuryMovementDto> {
    return this.request('POST', '/admin/treasury/movements', body);
  }

  treasuryMovements(): Promise<TreasuryMovementDto[]> {
    return this.request('GET', '/admin/treasury/movements');
  }
  /** Withdrawals parked because the balance was short. Nothing was sent. */
  listHeldPayouts(): Promise<AdminPayoutDto[]> {
    return this.request('GET', '/admin/payouts/held');
  }

  /** Totals plus the drift against the ledger — proves the queue is complete. */
  refundsSummary(): Promise<RefundsSummaryDto> {
    return this.request('GET', '/admin/refunds/summary');
  }
  /** Records the manual MoMo transfer and discharges the debt in the ledger. */
  markRefundPaid(id: string, body: MarkRefundPaidRequest): Promise<RefundDto> {
    return this.request('POST', `/admin/refunds/${id}/mark-paid`, body);
  }
  /** Could not send it. Moves no money — the obligation still stands. */
  markRefundFailed(id: string, reason: string): Promise<RefundDto> {
    return this.request('POST', `/admin/refunds/${id}/mark-failed`, { reason });
  }
  /**
   * Pay a family back for a lesson that has already settled, out of Sua's own
   * revenue. The tutor is not clawed back — their wallet may already be empty,
   * and a settled session is terminal.
   */
  goodwillRefund(body: {
    sessionId: string;
    amountMinor: number;
    reason: string;
  }): Promise<RefundDto> {
    return this.request('POST', '/admin/refunds/goodwill', body);
  }

  // --- cancellation (Phase D) ---
  cancelContract(contractId: string, body: AdminCancelContractRequest): Promise<ContractAmendmentDto> {
    return this.request('POST', `/admin/contracts/${contractId}/cancel`, body);
  }

  cancelSession(sessionId: string, body: AdminCancelSessionRequest = {}): Promise<SessionDto> {
    return this.request('POST', `/admin/sessions/${sessionId}/cancel`, body);
  }

  /**
   * Unfreeze a lesson delivered but never written up.
   *
   * `settle` supplies the missing write-up (the session goes to `verified` and
   * the ordinary sweep pays it, leaving the family their window to dispute);
   * `refund` cancels it and frees the escrow. The note is mandatory server-side.
   */
  resolveStuckSession(
    sessionId: string,
    body: { outcome: StuckSessionOutcome; note: string },
  ): Promise<SessionDto> {
    return this.request('POST', `/admin/sessions/${sessionId}/resolve`, body);
  }

  listSessions(filter: { status?: SessionStatus; contractId?: string } = {}): Promise<SessionDto[]> {
    const qs = new URLSearchParams();
    if (filter.status) qs.set('status', filter.status);
    if (filter.contractId) qs.set('contractId', filter.contractId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request('GET', `/admin/sessions${suffix}`);
  }

  // --- payments (status + reconcile a stuck/webhook-missed charge) ---
  listPayments(status?: PaymentStatus): Promise<PaymentDto[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request('GET', `/admin/payments${qs}`);
  }

  reconcilePayment(paymentId: string): Promise<ReconcilePaymentResponse> {
    return this.request('POST', `/admin/payments/${paymentId}/reconcile`);
  }

  // --- metrics / live-ops ---
  getMetrics(): Promise<OpsMetricsDto> {
    return this.request('GET', '/admin/metrics');
  }

  // --- scheduler / ops jobs ---
  runSchedulerJob(job: SchedulerJob): Promise<Record<string, number>> {
    return this.request('POST', `/admin/scheduler/${job}`);
  }

  // --- directory: find a person or an arrangement by name or phone ---
  /**
   * So the console never asks an operator to type a UUID. `roles` narrows the
   * search; an empty query returns nothing server-side, so callers need not
   * guard it.
   */
  searchUsers(q: string, roles?: readonly UserRole[]): Promise<DirectoryUserDto[]> {
    const qs = new URLSearchParams({ q });
    if (roles?.length) qs.set('role', roles.join(','));
    return this.request('GET', `/admin/directory/users?${qs.toString()}`);
  }

  searchContracts(q: string): Promise<DirectoryContractDto[]> {
    return this.request('GET', `/admin/directory/contracts?${new URLSearchParams({ q }).toString()}`);
  }

  // --- audited conversation read ---
  readConversation(contractId: string): Promise<MessagesResponse> {
    return this.request('GET', `/admin/conversations/${contractId}/messages`);
  }

  // --- compliance (Act 843) ---
  getConsentCoverage(): Promise<ConsentCoverageDto> {
    return this.request('GET', '/admin/compliance/consent-coverage');
  }

  /** Approved tutors who have not signed the Child Safety policy in force (decision 6B). */
  getChildSafetyRenewal(): Promise<ChildSafetyRenewalReportDto> {
    return this.request('GET', '/admin/compliance/child-safety');
  }

  /**
   * What would stop this person deleting their own account. An erasure skips
   * those checks, so the console reads this first and shows it.
   */
  getDeletionCheck(userId: string): Promise<AccountDeletionCheckDto> {
    return this.request('GET', `/admin/compliance/users/${userId}/deletion-check`);
  }

  eraseUser(userId: string): Promise<EraseUserResponse> {
    return this.request('POST', `/admin/compliance/users/${userId}/erase`);
  }

  // --- catalog reference (read-only) ---
  listCurrencies(): Promise<CatalogCurrency[]> {
    return this.request('GET', '/catalog/currencies');
  }

  listLevels(): Promise<CatalogLevel[]> {
    return this.request('GET', '/catalog/levels');
  }

  listSubjects(): Promise<CatalogSubject[]> {
    return this.request('GET', '/catalog/subjects');
  }

  listPricingBands(): Promise<CatalogPricingBand[]> {
    return this.request('GET', '/catalog/pricing-bands');
  }

  listFeeRules(): Promise<CatalogFeeRule[]> {
    return this.request('GET', '/catalog/fee-rules');
  }

  // --- catalog management (admin-only; soft-delete) ---
  createSubject(body: CreateSubjectRequest): Promise<CatalogSubject> {
    return this.request('POST', '/admin/catalog/subjects', body);
  }
  updateSubject(id: string, body: UpdateSubjectRequest): Promise<CatalogSubject> {
    return this.request('PUT', `/admin/catalog/subjects/${id}`, body);
  }
  createLevel(body: CreateLevelRequest): Promise<CatalogLevel> {
    return this.request('POST', '/admin/catalog/levels', body);
  }
  updateLevel(id: number, body: UpdateLevelRequest): Promise<CatalogLevel> {
    return this.request('PUT', `/admin/catalog/levels/${id}`, body);
  }
  createPricingBand(body: CreatePricingBandRequest): Promise<CatalogPricingBand> {
    return this.request('POST', '/admin/catalog/pricing-bands', body);
  }
  updatePricingBand(id: string, body: UpdatePricingBandRequest): Promise<CatalogPricingBand> {
    return this.request('PUT', `/admin/catalog/pricing-bands/${id}`, body);
  }
  createFeeRule(body: CreateFeeRuleRequest): Promise<CatalogFeeRule> {
    return this.request('POST', '/admin/catalog/fee-rules', body);
  }
  updateFeeRule(id: string, body: UpdateFeeRuleRequest): Promise<CatalogFeeRule> {
    return this.request('PUT', `/admin/catalog/fee-rules/${id}`, body);
  }
  createCurrency(body: CreateCurrencyRequest): Promise<CatalogCurrency> {
    return this.request('POST', '/admin/catalog/currencies', body);
  }
  updateCurrency(code: string, body: UpdateCurrencyRequest): Promise<CatalogCurrency> {
    return this.request('PUT', `/admin/catalog/currencies/${code}`, body);
  }

  // --- public holidays (days with no lessons) ---
  listHolidays(): Promise<HolidayDto[]> {
    return this.request('GET', '/admin/holidays');
  }
  /** How many upcoming lessons a date would take off the timetable. */
  holidayImpact(date: string): Promise<HolidayImpactDto> {
    return this.request('GET', `/admin/holidays/impact?date=${encodeURIComponent(date)}`);
  }
  addHoliday(body: CreateHolidayRequest): Promise<HolidayAddedDto> {
    return this.request('POST', '/admin/holidays', body);
  }
  /** Removes the holiday and puts that day's lessons back. */
  removeHoliday(id: string): Promise<HolidayRemovedDto> {
    return this.request('DELETE', `/admin/holidays/${id}`);
  }
}

/** Pull a human-readable message out of a Nest error body (string or string[]). */
async function extractError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) {
      return body.message.join(', ');
    }
    if (body.message) {
      return body.message;
    }
  } catch {
    // non-JSON body
  }
  return res.statusText || `Request failed (${res.status})`;
}
