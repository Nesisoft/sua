import type {
  SetLessonLocationRequest,
  SuggestLessonLocationRequest,
  MeetingPointDto,
  ConsentStatusDto,
  AccountDeletionCheckDto,
  AddTeacherReferenceRequest,
  AddTeacherSubjectRequest,
  BookingDetailDto,
  BookingDto,
  CancelBookingResponse,
  CheckinTokenResponse,
  ConductComplaintDto,
  PolicyDocumentDto,
  RefundDto,
  SupportChannelsDto,
  PolicySummaryDto,
  MeetingLinkDto,
  VirtualJoinResponse,
  PolicyType,
  ReconsentPolicyType,
  ContractEscrowDto,
  ContractStopDto,
  WelfareReportDto,
  ContractAmendmentDto,
  ConversationListItem,
  CreateBookingRequest,
  CreateComplaintRequest,
  CreateWelfareReportRequest,
  CreateWardDeviceResponse,
  CreateWardRequest,
  DataExportDto,
  DisputeDetailDto,
  DisputeDto,
  EraseUserResponse,
  FundEscrowRequest,
  FundEscrowResponse,
  MessageDto,
  MessagesResponse,
  NotificationDto,
  ParentProfileDto,
  PayBookingResponse,
  PaymentDto,
  ProgressSummaryDto,
  PayoutDto,
  PayoutPreferenceDto,
  ProposeAmendmentRequest,
  PublicTeacherDto,
  ReconcilePaymentResponse,
  RegisterDeviceRequest,
  LogoutRequest,
  RequestPayoutRequest,
  SessionDetailDto,
  SessionDto,
  StudentJoinCodeResponse,
  WardDeviceDto,
  ContractReviewResponse,
  ReviewDto,
  SubmitReviewRequest,
  ReportReviewResponse,
  ReviewReportReason,
  SubmitSessionLogRequest,
  TeacherAvailabilityWindow,
  TeacherLevelDto,
  TeacherDocumentDto,
  TeacherProfileDto,
  TeacherReviewsResponse,
  TeacherSearchQuery,
  TeacherEarningsDto,
  TeacherVerificationStatusDto,
  SetTeacherLevelsRequest,
  SetTeacherPhotoRequest,
  TeacherPhotoReviewDto,
  UpdateParentProfileRequest,
  UpdatePayoutPreferenceRequest,
  UpdateTeacherProfileRequest,
  UpdateWardRequest,
  WalletDto,
  WardDto,
} from '@sua/shared';
import type { AuthApp, WithdrawableConsentType } from '@sua/shared';
import { ApiError, errorFromText, extractError, NO_RESPONSE_STATUS } from './errors';

/**
 * Hard deadline for any single request.
 *
 * React Native's fetch never rejects on a half-open socket — a real hazard on
 * intermittent 3G — so without this a check-in or a payment call spins forever,
 * TanStack's retry never fires because the promise never settles, and the user
 * has no idea whether anything happened. 20s is long enough for a slow mobile
 * network and short enough to be actionable.
 */
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Deadline for sending a file. A 10 MB certificate over a weak 3G signal can
 * genuinely take a minute or more, so the ordinary 20s would fail uploads that
 * were going to succeed; two minutes still settles a transfer that has died.
 */
const FILE_TIMEOUT_MS = 120_000;

/**
 * Sends a file's bytes as a request body and reports what came back. A device
 * adapter supplies it, because how a file is streamed differs by platform (a
 * native file URI on a phone, a Blob on web) — the client owns the URL, the
 * auth header and what to do with the answer.
 */
export type FileSender = (
  url: string,
  headers: Record<string, string>,
) => Promise<{ status: number; body: string }>;

/**
 * The longest a request waits for the stored session to be read (see
 * `holdRequestsUntil`). Reading it is one secure-store call, normally tens of
 * milliseconds; this only bounds the case where it never finishes. After it the
 * request goes out as it always used to — a wrong-but-recoverable 401 is better
 * than a screen that waits forever.
 */
export const REQUEST_HOLD_MAX_MS = 5_000;

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  userId: string;
  role: string;
  /** True when this verify created a brand-new account (route to onboarding). */
  created: boolean;
}

export interface Registration {
  fullName?: string;
  acceptTerms: boolean;
  acceptPrivacy: boolean;
  role?: 'teacher' | 'parent';
}

export interface CatalogSubject {
  id: string;
  name: string;
  levelId: number;
  isActive: boolean;
}

/** A curriculum level from GET /catalog/levels (e.g. Primary 1 … SHS 3, Tertiary). */
export interface CatalogLevel {
  id: number;
  code: string;
  name: string;
  examContext: string | null;
  sortOrder: number;
}

export interface SignedUpload {
  url: string;
  key: string;
  expiresIn: number;
  /**
   * The type the server SIGNED into the URL (normalised). Send exactly this as
   * the PUT's `content-type` — the signature covers it, so anything else is a
   * 403.
   */
  contentType: string;
  /**
   * The byte count the server SIGNED into the URL as `content-length`. The PUT
   * must carry exactly this many bytes — which it does when the client measured
   * the same file it then sends.
   */
  sizeBytes: number;
}

/** A row from GET /catalog/pricing-bands — the allowed hourly-rate range for a level. */
export interface CatalogPricingBand {
  id: string;
  levelId: number;
  currency: string;
  minRateMinor: number;
  maxRateMinor: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

/** A row from GET /catalog/fee-rules — drives the client-side booking-fee preview. */
export interface CatalogFeeRule {
  currency: string;
  bookingFeePctBps: number;
  bookingFeeMinMinor: number;
  bookingFeeMaxMinor: number;
  commissionBps: number;
  /** Sibling discount, by the order children are added to a booking. */
  ward2DiscountBps: number;
  ward3plusDiscountBps: number;
  minContractMonths: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: { id: string; role: string };
  created?: boolean;
}

/**
 * Fully-typed Sua API client shared by both mobile apps. Transport only — token
 * storage + refresh orchestration live in the auth store, which sets the token
 * here and supplies an `onUnauthorized` hook for a single silent retry.
 */
export class SuaApi {
  private token?: string;
  private onUnauthorized?: () => Promise<string | null>;
  private held?: Promise<void>;
  private holdMaxMs = REQUEST_HOLD_MAX_MS;

  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch.bind(globalThis),
    private readonly timeoutMs: number = REQUEST_TIMEOUT_MS,
  ) {}

  setToken(token?: string): void {
    this.token = token;
  }

  /**
   * Hold every request until `gate` settles.
   *
   * The auth store reads the saved session asynchronously, and on a cold start
   * a screen can ask for its data before that read finishes — a deep link opens
   * a stack screen directly, and React runs a child's effects before the root
   * layout's, which is where the read is started. That first request went out
   * with no token, 401'd, and the 401 then ROTATED a refresh token that was
   * perfectly good. Holding until the read is done means it carries the token
   * it should have had all along.
   *
   * Bounded by `maxWaitMs`, and either outcome of `gate` releases it: this must
   * only ever delay a request, never strand one.
   */
  holdRequestsUntil(gate: Promise<unknown>, maxWaitMs: number = REQUEST_HOLD_MAX_MS): void {
    const held = gate.then(
      () => undefined,
      () => undefined,
    );
    this.held = held;
    this.holdMaxMs = maxWaitMs;
    // Once released, later requests skip the wait entirely.
    void held.then(() => {
      if (this.held === held) this.held = undefined;
    });
  }

  private async waitForHold(): Promise<void> {
    const held = this.held;
    if (!held) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const giveUp = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.holdMaxMs);
    });
    try {
      await Promise.race([held, giveUp]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Register a callback that refreshes the access token on a 401 (returns the new token or null). */
  setUnauthorizedHandler(handler?: () => Promise<string | null>): void {
    this.onUnauthorized = handler;
  }

  private async request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
    // Before the token is read below, never after: the hold exists so this
    // line sees the restored session rather than nothing.
    if (this.held) await this.waitForHold();
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.token) headers.authorization = `Bearer ${this.token}`;

    // Two mechanisms, deliberately. `abort()` frees the socket, and the raced
    // rejection settles OUR promise even if the fetch implementation ignores the
    // signal — which is the whole failure mode being defended against, so it
    // would be careless to depend on the thing that is misbehaving.
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(this.timeoutError());
      }, this.timeoutMs);
    });

    try {
      const call = this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      // The loser of the race must not surface as an unhandled rejection.
      call.catch(() => undefined);
      const res = await Promise.race([call, deadline]);

      if (res.status === 401 && retry && this.onUnauthorized) {
        const refreshed = await this.onUnauthorized();
        if (refreshed) {
          this.token = refreshed;
          return this.request<T>(method, path, body, false);
        }
      }
      if (!res.ok) throw new ApiError(res.status, await extractError(res));
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    } catch (err) {
      if (controller.signal.aborted) throw this.timeoutError();
      throw err;
    } finally {
      // Always clear — a stray timer would abort a later, unrelated retry.
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Send a file to the API, with the same sign-in rules as every other request:
   * it waits for the saved session, carries the token, and on a 401 refreshes
   * once and sends again. `send` is called again on that retry, so it must read
   * the file afresh each time.
   */
  async sendFile<T>(path: string, send: FileSender, retry = true): Promise<T> {
    if (this.held) await this.waitForHold();
    const headers: Record<string, string> = {};
    if (this.token) headers.authorization = `Bearer ${this.token}`;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new ApiError(NO_RESPONSE_STATUS, 'The upload timed out. Check your connection and try again.')),
        FILE_TIMEOUT_MS,
      );
    });
    try {
      const call = send(`${this.baseUrl}${path}`, headers);
      call.catch(() => undefined);
      const res = await Promise.race([call, deadline]);
      if (res.status === 401 && retry && this.onUnauthorized) {
        const refreshed = await this.onUnauthorized();
        if (refreshed) {
          this.token = refreshed;
          return this.sendFile<T>(path, send, false);
        }
      }
      if (res.status < 200 || res.status >= 300) {
        throw new ApiError(res.status, errorFromText(res.status, res.body));
      }
      return (res.body ? JSON.parse(res.body) : undefined) as T;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private timeoutError(): ApiError {
    return new ApiError(
      NO_RESPONSE_STATUS,
      'The request timed out. Check your connection and try again.',
    );
  }

  // --- legal policies (public) ---
  listPolicies(): Promise<PolicySummaryDto[]> {
    return this.request('GET', '/policies');
  }

  /**
   * A published document — the one in force, or, given `version`, the text of
   * an earlier version (the one a consent record says someone accepted).
   */
  getPolicy(type: PolicyType, version?: string): Promise<PolicyDocumentDto> {
    const query = version ? `?version=${encodeURIComponent(version)}` : '';
    return this.request('GET', `/policies/${type}${query}`);
  }

  /**
   * How to reach Sua. Public on purpose — the help screen has to work for a
   * user who cannot sign in, which is the population most likely to need it.
   */
  getSupportChannels(): Promise<SupportChannelsDto> {
    return this.request('GET', '/support');
  }

  /** Refunds Sua owes this parent (the `refund_owed` notification points here). */
  listMyRefunds(): Promise<RefundDto[]> {
    return this.request('GET', '/me/refunds');
  }

  // --- auth ---
  requestOtp(phoneE164: string): Promise<unknown> {
    return this.request('POST', '/auth/otp/request', { phoneE164 });
  }

  /**
   * `app` tells the server WHICH front end is signing in, so it can refuse a
   * tutor's number in the Parent app (and vice versa) instead of issuing a
   * perfectly valid session for the wrong UI. Always pass it — it is only
   * optional on the wire for backwards compatibility with older clients.
   */
  async verifyOtp(
    phoneE164: string,
    code: string,
    registration?: Registration,
    app?: AuthApp,
  ): Promise<AuthSession> {
    const res = await this.request<AuthResponse>('POST', '/auth/otp/verify', {
      phoneE164,
      code,
      ...registration,
      ...(app ? { app } : {}),
    });
    const session: AuthSession = {
      accessToken: res.accessToken,
      refreshToken: res.refreshToken,
      userId: res.user.id,
      role: res.user.role,
      created: res.created ?? false,
    };
    this.setToken(session.accessToken);
    return session;
  }

  /**
   * Rotate the token pair. `retry: false` is load-bearing — the refresh call is
   * what `onUnauthorized` itself invokes, so letting a 401 here re-enter the
   * handler would recurse into an expired-token loop instead of logging out.
   */
  refresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
    return this.request('POST', '/auth/refresh', { refreshToken }, false);
  }

  /**
   * End this session. `pushToken` is this phone's push token, when it has one:
   * the server forgets it for this account, so the phone stops receiving the
   * account's notifications. Left out of the body when absent, so an API that
   * predates the field still accepts the request.
   */
  logout(refreshToken: string, pushToken?: string): Promise<void> {
    const body: LogoutRequest = pushToken ? { refreshToken, pushToken } : { refreshToken };
    return this.request('POST', '/auth/logout', body);
  }

  // --- catalog ---
  listSubjects(): Promise<CatalogSubject[]> {
    return this.request('GET', '/catalog/subjects');
  }
  listFeeRules(): Promise<CatalogFeeRule[]> {
    return this.request('GET', '/catalog/fee-rules');
  }
  listLevels(): Promise<CatalogLevel[]> {
    return this.request('GET', '/catalog/levels');
  }
  listPricingBands(): Promise<CatalogPricingBand[]> {
    return this.request('GET', '/catalog/pricing-bands');
  }

  // --- teacher onboarding ---
  getProfile(): Promise<TeacherProfileDto> {
    return this.request('GET', '/teachers/me');
  }
  getStatus(): Promise<TeacherVerificationStatusDto> {
    return this.request('GET', '/teachers/me/status');
  }
  updateProfile(body: UpdateTeacherProfileRequest): Promise<TeacherProfileDto> {
    return this.request('PUT', '/teachers/me/profile', body);
  }
  setAvailability(acceptingBookings: boolean): Promise<TeacherProfileDto> {
    return this.request('PUT', '/teachers/me/availability', { acceptingBookings });
  }
  getAvailabilityWindows(): Promise<TeacherAvailabilityWindow[]> {
    return this.request('GET', '/teachers/me/availability/windows');
  }
  setAvailabilityWindows(windows: TeacherAvailabilityWindow[]): Promise<TeacherAvailabilityWindow[]> {
    return this.request('PUT', '/teachers/me/availability/windows', { windows });
  }
  getMyLevels(): Promise<TeacherLevelDto[]> {
    return this.request('GET', '/teachers/me/levels');
  }
  setMyLevels(body: SetTeacherLevelsRequest): Promise<TeacherProfileDto> {
    return this.request('PUT', '/teachers/me/levels', body);
  }
  addSubject(body: AddTeacherSubjectRequest): Promise<TeacherProfileDto> {
    return this.request('POST', '/teachers/me/subjects', body);
  }
  removeSubject(teacherSubjectId: string): Promise<TeacherProfileDto> {
    return this.request('DELETE', `/teachers/me/subjects/${teacherSubjectId}`);
  }
  setGhanaCard(cardNumber: string): Promise<{ hasGhanaCard: true }> {
    return this.request('PUT', '/teachers/me/ghana-card', { number: cardNumber });
  }
  createUpload(contentType: string, sizeBytes: number): Promise<SignedUpload> {
    return this.request('POST', '/storage/uploads', { contentType, sizeBytes });
  }
  /**
   * Send a profile photo for review. Takes the object KEY from `createUpload`,
   * never a URL — the server will not accept one, and the photo is not shown to
   * any family until an admin approves it. An already-approved photo stays on
   * show meanwhile.
   */
  setProfilePhoto(body: SetTeacherPhotoRequest): Promise<TeacherPhotoReviewDto> {
    return this.request('PUT', '/teachers/me/photo', body);
  }
  removeProfilePhoto(): Promise<TeacherPhotoReviewDto> {
    return this.request('DELETE', '/teachers/me/photo');
  }
  /**
   * Upload a verification document. The file goes to the API itself, which
   * encrypts it before storing it — so there is no upload link and no key to
   * register afterwards. `send` streams the bytes (see `imagePickerUploader`).
   */
  uploadDocument(docType: string, send: FileSender): Promise<TeacherDocumentDto> {
    return this.sendFile(`/teachers/me/documents/${encodeURIComponent(docType)}`, send);
  }
  addReference(body: AddTeacherReferenceRequest): Promise<TeacherProfileDto> {
    return this.request('POST', '/teachers/me/references', body);
  }
  removeReference(referenceId: string): Promise<TeacherProfileDto> {
    return this.request('DELETE', `/teachers/me/references/${referenceId}`);
  }
  signSafetyDeclaration(policyVersion: string): Promise<{ signed: true; policyVersion: string }> {
    return this.request('POST', '/teachers/me/safety-declaration', { policyVersion });
  }
  submitVerification(): Promise<TeacherVerificationStatusDto> {
    return this.request('POST', '/teachers/me/submit');
  }

  // --- sessions ---
  listSessions(): Promise<SessionDto[]> {
    return this.request('GET', '/sessions/me');
  }
  getSession(id: string): Promise<SessionDetailDto> {
    return this.request('GET', `/sessions/${id}`);
  }
  arrive(sessionId: string): Promise<{ sessionId: string; kind: string; nonce: string; expiresAt: string }> {
    return this.request('POST', `/sessions/${sessionId}/arrive`);
  }
  scanClose(sessionId: string, nonce: string): Promise<SessionDto> {
    return this.request('POST', `/sessions/${sessionId}/scan-close`, { nonce });
  }
  /**
   * Typed as the shared `VirtualJoinResponse`, not a hand-written subset. The
   * server resolves and returns `externalLink` on EVERY join — deliberately, so
   * a joiner (including an account-free student redeeming a code) has somewhere
   * to go — and an inline `{status, bothJoined}` silently threw it away.
   */
  virtualJoin(sessionId: string, externalLink?: string): Promise<VirtualJoinResponse> {
    return this.request('POST', `/sessions/${sessionId}/join`, { externalLink });
  }
  virtualClose(sessionId: string): Promise<SessionDto> {
    return this.request('POST', `/sessions/${sessionId}/virtual-close`);
  }
  reportNoAccess(sessionId: string, note?: string): Promise<SessionDto> {
    return this.request('POST', `/sessions/${sessionId}/no-access`, { note });
  }
  // parent-side check-in: scan the teacher's open code, then show a close code
  scanOpen(sessionId: string, nonce: string, lat?: number, lng?: number): Promise<SessionDto> {
    return this.request('POST', `/sessions/${sessionId}/scan-open`, { nonce, lat, lng });
  }
  generateCloseCode(sessionId: string): Promise<CheckinTokenResponse> {
    return this.request('POST', `/sessions/${sessionId}/close-code`);
  }
  createStudentJoinCode(sessionId: string): Promise<StudentJoinCodeResponse> {
    return this.request('POST', `/sessions/${sessionId}/student-join-code`);
  }
  submitLog(sessionId: string, body: SubmitSessionLogRequest): Promise<unknown> {
    return this.request('POST', `/sessions/${sessionId}/log`, body);
  }

  // --- reviews (public) ---
  listTeacherReviews(teacherId: string): Promise<TeacherReviewsResponse> {
    return this.request('GET', `/teachers/${teacherId}/reviews`);
  }
  submitReview(contractId: string, body: SubmitReviewRequest): Promise<unknown> {
    return this.request('POST', `/contracts/${contractId}/review`, body);
  }
  /** Report a review showing on a tutor's profile. Sua decides; a report hides nothing by itself. */
  reportReview(reviewId: string, reason: ReviewReportReason): Promise<ReportReviewResponse> {
    return this.request('POST', `/reviews/${reviewId}/report`, { reason });
  }
  /**
   * This parent's review of a contract, or null if they have not left one.
   *
   * A review is one per contract, but the session screen offered "Leave a
   * review" on EVERY verified session — on a term contract that is well over a
   * hundred, each dead-ending in a 400 after the parent had picked stars and
   * typed a comment. The screen has to know first.
   */
  async getContractReview(contractId: string): Promise<ReviewDto | null> {
    // The endpoint wraps its answer (`{ review }`) because a bare `null` from a
    // Nest handler is a 200 with an empty body, which `request` throws on.
    const res = await this.request<ContractReviewResponse>('GET', `/contracts/${contractId}/review`);
    return res.review;
  }

  // --- disputes + safeguarding (trust) ---
  raiseDispute(sessionId: string, reason: string): Promise<DisputeDetailDto> {
    return this.request('POST', `/sessions/${sessionId}/dispute`, { reason });
  }
  listMyDisputes(): Promise<DisputeDto[]> {
    return this.request('GET', '/disputes/mine');
  }
  getDispute(id: string): Promise<DisputeDetailDto> {
    return this.request('GET', `/disputes/${id}`);
  }
  addDisputeEvidence(id: string, statement: string): Promise<DisputeDetailDto> {
    return this.request('POST', `/disputes/${id}/evidence`, { statement });
  }
  withdrawDispute(id: string): Promise<DisputeDto> {
    return this.request('POST', `/disputes/${id}/withdraw`);
  }
  fileComplaint(body: CreateComplaintRequest): Promise<ConductComplaintDto> {
    return this.request('POST', '/conduct/complaints', body);
  }

  /**
   * Report a welfare concern about a CHILD or HOUSEHOLD — the path the tutor's
   * signed child-safety declaration promises. Distinct from fileComplaint, which
   * reports a concern ABOUT A TUTOR.
   */
  createWelfareReport(body: CreateWelfareReportRequest): Promise<WelfareReportDto> {
    return this.request('POST', '/welfare-reports', body);
  }

  listMyWelfareReports(): Promise<WelfareReportDto[]> {
    return this.request('GET', '/welfare-reports/me');
  }

  // --- discovery (public) ---
  searchTeachers(query: TeacherSearchQuery = {}): Promise<PublicTeacherDto[]> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const suffix = qs.toString();
    return this.request('GET', `/teachers${suffix ? `?${suffix}` : ''}`);
  }
  getTeacher(id: string): Promise<PublicTeacherDto> {
    return this.request('GET', `/teachers/${id}`);
  }

  // --- parent profile + wards ---
  getParentProfile(): Promise<ParentProfileDto> {
    return this.request('GET', '/parents/me');
  }
  updateParentProfile(body: UpdateParentProfileRequest): Promise<ParentProfileDto> {
    return this.request('PUT', '/parents/me/profile', body);
  }
  listWards(): Promise<WardDto[]> {
    return this.request('GET', '/parents/me/wards');
  }
  createWard(body: CreateWardRequest): Promise<WardDto> {
    return this.request('POST', '/parents/me/wards', body);
  }
  updateWard(id: string, body: UpdateWardRequest): Promise<WardDto> {
    return this.request('PUT', `/parents/me/wards/${id}`, body);
  }
  deleteWard(id: string): Promise<void> {
    return this.request('DELETE', `/parents/me/wards/${id}`);
  }
  /*
   * Ward-device pairing. DELIBERATELY UNWIRED — no screen calls these.
   *
   * The endpoints are real and tested, but nothing can redeem a pairing code
   * (there is no device client), and a paired device could only ever OPEN a
   * session: `closeCode` is parent-only and `scanClose` is teacher-only, so a
   * child-opened lesson would sit `open` until the 6h stuck-session alert. The
   * parent screen used to hand out a code that led nowhere; that button is gone.
   *
   * Kept because they are exactly the client a device surface would need. Before
   * wiring one back up, settle who may CLOSE a session a child opened — that is
   * a change to the co-presence actor model, not a UI task.
   */
  listWardDevices(wardId: string): Promise<WardDeviceDto[]> {
    return this.request('GET', `/parents/me/wards/${wardId}/devices`);
  }
  createWardDevice(wardId: string, deviceLabel?: string): Promise<CreateWardDeviceResponse> {
    return this.request('POST', `/parents/me/wards/${wardId}/devices`, { deviceLabel });
  }
  revokeWardDevice(wardId: string, deviceId: string): Promise<void> {
    return this.request('POST', `/parents/me/wards/${wardId}/devices/${deviceId}/revoke`);
  }

  // --- booking ---
  listBookings(): Promise<BookingDto[]> {
    return this.request('GET', '/bookings');
  }
  getBooking(id: string): Promise<BookingDetailDto> {
    return this.request('GET', `/bookings/${id}`);
  }
  createBooking(body: CreateBookingRequest): Promise<BookingDetailDto> {
    return this.request('POST', '/bookings', body);
  }
  payBooking(id: string): Promise<PayBookingResponse> {
    return this.request('POST', `/bookings/${id}/pay`);
  }
  cancelBooking(id: string, reason?: string): Promise<CancelBookingResponse> {
    return this.request('POST', `/bookings/${id}/cancel`, reason ? { reason } : {});
  }

  // --- escrow (monthly funding) ---
  /** What this month costs, what is funded, and whether sessions are paused. */
  /** Every live arrangement's escrow state — what is owed and by when. */
  listMyEscrow(): Promise<ContractEscrowDto[]> {
    return this.request('GET', '/me/escrow');
  }

  getContractEscrow(contractId: string): Promise<ContractEscrowDto> {
    return this.request('GET', `/contracts/${contractId}/escrow`);
  }

  /** Whether a rolling arrangement is stopping after this month, and who chose it. */
  getContractStop(contractId: string): Promise<ContractStopDto> {
    return this.request('GET', `/contracts/${contractId}/stop`);
  }

  /** Stop after this month — either party, no approval needed. */
  stopContract(contractId: string): Promise<ContractStopDto> {
    return this.request('POST', `/contracts/${contractId}/stop`);
  }

  /** The one who chose to stop changes their mind. */
  undoContractStop(contractId: string): Promise<ContractStopDto> {
    return this.request('DELETE', `/contracts/${contractId}/stop`);
  }

  /** Ask for carried-forward credit back instead of it covering next month. */
  refundEscrowCredit(contractId: string): Promise<{ refundedMinor: number }> {
    return this.request('POST', `/contracts/${contractId}/escrow/refund-credit`, {});
  }

  fundEscrow(contractId: string, body: FundEscrowRequest = {}): Promise<FundEscrowResponse> {
    return this.request('POST', `/contracts/${contractId}/escrow/fund`, body);
  }

  // --- payments (status + reconcile a stuck/webhook-missed charge) ---
  listMyPayments(): Promise<PaymentDto[]> {
    return this.request('GET', '/me/payments');
  }
  reconcilePayment(id: string): Promise<ReconcilePaymentResponse> {
    return this.request('POST', `/me/payments/${id}/reconcile`);
  }

  // --- wallet ---
  getWallet(): Promise<WalletDto> {
    return this.request('GET', '/wallet/me');
  }
  getEarnings(): Promise<TeacherEarningsDto> {
    return this.request('GET', '/wallet/me/earnings');
  }
  listPayouts(): Promise<PayoutDto[]> {
    return this.request('GET', '/wallet/me/payouts');
  }
  requestPayout(body: RequestPayoutRequest): Promise<PayoutDto> {
    return this.request('POST', '/wallet/me/payouts', body);
  }
  getPayoutPreference(): Promise<PayoutPreferenceDto> {
    return this.request('GET', '/wallet/me/payout-preferences');
  }
  updatePayoutPreference(body: UpdatePayoutPreferenceRequest): Promise<PayoutPreferenceDto> {
    return this.request('PUT', '/wallet/me/payout-preferences', body);
  }

  // --- comms ---
  listConversations(): Promise<ConversationListItem[]> {
    return this.request('GET', '/me/conversations');
  }
  listMessages(contractId: string): Promise<MessagesResponse> {
    return this.request('GET', `/contracts/${contractId}/messages`);
  }
  sendMessage(contractId: string, body: string): Promise<MessageDto> {
    return this.request('POST', `/contracts/${contractId}/messages`, { body });
  }
  markMessagesRead(contractId: string): Promise<void> {
    return this.request('POST', `/contracts/${contractId}/messages/read`);
  }
  listNotifications(): Promise<NotificationDto[]> {
    return this.request('GET', '/me/notifications');
  }
  markNotificationRead(id: string): Promise<void> {
    return this.request('POST', `/me/notifications/${id}/read`);
  }
  registerDevice(body: RegisterDeviceRequest): Promise<void> {
    return this.request('PUT', '/me/devices', body);
  }

  // --- progress summaries ---
  listProgressSummaries(): Promise<ProgressSummaryDto[]> {
    return this.request('GET', '/me/progress-summaries');
  }
  listContractProgress(contractId: string): Promise<ProgressSummaryDto[]> {
    return this.request('GET', `/contracts/${contractId}/progress-summaries`);
  }

  // --- contract amendments ---
  listAmendments(contractId: string): Promise<ContractAmendmentDto[]> {
    return this.request('GET', `/contracts/${contractId}/amendments`);
  }
  proposeAmendment(contractId: string, body: ProposeAmendmentRequest): Promise<ContractAmendmentDto> {
    return this.request('POST', `/contracts/${contractId}/amendments`, body);
  }
  respondAmendment(id: string, decision: 'approve' | 'reject'): Promise<ContractAmendmentDto> {
    return this.request('POST', `/amendments/${id}/respond`, { decision });
  }
  withdrawAmendment(id: string): Promise<ContractAmendmentDto> {
    return this.request('POST', `/amendments/${id}/withdraw`);
  }

  // --- the meeting point (where an in-person lesson happens) ---
  /**
   * Either party's view. Returns a shaped "not yet / no longer" object rather
   * than throwing, so a screen can render the right explanation instead of an
   * error.
   */
  getMeetingPoint(contractId: string): Promise<MeetingPointDto> {
    return this.request('GET', `/contracts/${contractId}/meeting-point`);
  }
  /** Parent only — a tutor must never write the place they are sent to. */
  setLessonLocation(contractId: string, body: SetLessonLocationRequest): Promise<MeetingPointDto> {
    return this.request('PUT', `/contracts/${contractId}/location`, body);
  }
  /**
   * Tutor only — a correction proposed after actually going there. It writes a
   * SUGGESTION, never the location: the parent approving is what applies it.
   */
  suggestLessonLocation(
    contractId: string,
    body: SuggestLessonLocationRequest,
  ): Promise<MeetingPointDto> {
    return this.request('POST', `/contracts/${contractId}/location/suggestion`, body);
  }
  /** Parent only: accept the tutor's correction. */
  approveLessonLocationSuggestion(contractId: string): Promise<MeetingPointDto> {
    return this.request('POST', `/contracts/${contractId}/location/suggestion/approve`);
  }
  /** Parent only: decline it. Nothing moves, and the tutor is told. */
  rejectLessonLocationSuggestion(contractId: string): Promise<MeetingPointDto> {
    return this.request('POST', `/contracts/${contractId}/location/suggestion/reject`);
  }

  // --- re-consent after a material policy change ---
  /**
   * The contract's standing video room (migration 0015). Tutor-only, and
   * settable OUTSIDE a join — the point of the change: the 24h-ahead reminder
   * asks for a link and there was previously nowhere to put one.
   */
  setMeetingLink(contractId: string, externalLink: string | null): Promise<MeetingLinkDto> {
    return this.request('PUT', `/contracts/${contractId}/meeting-link`, { externalLink });
  }

  getConsentStatus(): Promise<ConsentStatusDto> {
    return this.request('GET', '/me/consents/status');
  }
  reacceptConsents(types: ReconsentPolicyType[]): Promise<ConsentStatusDto> {
    return this.request('POST', '/me/consents/reaccept', { types });
  }

  // --- Act 843 self-service ---
  exportMyData(): Promise<DataExportDto> {
    return this.request('GET', '/me/data-export');
  }
  /**
   * Only a consent that can be withdrawn on its own. Withdrawing the Terms or
   * Privacy Policy means closing the account, and withdrawing children's-data
   * consent means removing the child; the server refuses both with a 409 naming
   * that route (decisions 4B and 3B).
   */
  withdrawConsent(type: WithdrawableConsentType): Promise<{ withdrawn: number }> {
    return this.request('POST', `/me/consents/${type}/withdraw`);
  }
  /** Pre-flight: is self-serve deletion currently allowed, and if not, why? */
  checkAccountDeletion(): Promise<AccountDeletionCheckDto> {
    return this.request('GET', '/me/account/deletion-check');
  }
  /** Irreversible. Anonymizes PII, deactivates the account, invalidates tokens. */
  deleteAccount(): Promise<EraseUserResponse> {
    return this.request('POST', '/me/account/delete');
  }
}
