import { useQuery } from '@tanstack/react-query';
import type { PolicyType } from '@sua/shared';
import { useApi } from '../provider';
import { qk } from './keys';

/** Read hooks over the shared SuaApi. Mutations live in screens (useApi + useMutation). */

export function useProfile() {
  const api = useApi();
  return useQuery({ queryKey: qk.profile, queryFn: () => api.getProfile() });
}

export function useStatus() {
  const api = useApi();
  return useQuery({ queryKey: qk.status, queryFn: () => api.getStatus() });
}

export function useAvailabilityWindows() {
  const api = useApi();
  return useQuery({ queryKey: qk.availabilityWindows, queryFn: () => api.getAvailabilityWindows() });
}

export function useSubjects() {
  const api = useApi();
  return useQuery({ queryKey: qk.subjects, queryFn: () => api.listSubjects(), staleTime: 3_600_000 });
}

export function useFeeRules() {
  const api = useApi();
  return useQuery({ queryKey: qk.feeRules, queryFn: () => api.listFeeRules(), staleTime: 3_600_000 });
}

export function useLevels() {
  const api = useApi();
  return useQuery({ queryKey: qk.levels, queryFn: () => api.listLevels(), staleTime: 3_600_000 });
}

export function usePricingBands() {
  const api = useApi();
  return useQuery({ queryKey: qk.pricingBands, queryFn: () => api.listPricingBands(), staleTime: 3_600_000 });
}

export function useSessions() {
  const api = useApi();
  return useQuery({ queryKey: qk.sessions, queryFn: () => api.listSessions() });
}

/**
 * Statuses where a counterparty action can move the session at any moment
 * (arrive → scan-open → scan-close, or virtual dual-tap). While the detail
 * screen sits in one of these, we poll so the *other* party's action shows up
 * without a manual reload. Polling auto-stops once the session leaves this set,
 * and TanStack pauses it while the app is backgrounded (refetchIntervalInBackground
 * defaults to false) — so it stays data/battery-frugal.
 */
const LIVE_SESSION_STATUSES = ['scheduled', 'reminded', 'teacher_arrived', 'open', 'closed'];

export function useSession(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: qk.session(id),
    queryFn: () => api.getSession(id),
    enabled: !!id,
    refetchInterval: (query) =>
      LIVE_SESSION_STATUSES.includes(query.state.data?.status ?? '') ? 4000 : false,
  });
}

export function useWallet() {
  const api = useApi();
  return useQuery({ queryKey: qk.wallet, queryFn: () => api.getWallet() });
}

export function useEarnings() {
  const api = useApi();
  return useQuery({ queryKey: qk.earnings, queryFn: () => api.getEarnings() });
}

export function usePayouts() {
  const api = useApi();
  return useQuery({ queryKey: qk.payouts, queryFn: () => api.listPayouts() });
}

export function usePayoutPreference() {
  const api = useApi();
  return useQuery({ queryKey: qk.payoutPreference, queryFn: () => api.getPayoutPreference() });
}

export function useTeacherReviews(teacherId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.reviews(teacherId ?? 'me'),
    queryFn: () => api.listTeacherReviews(teacherId as string),
    enabled: !!teacherId,
  });
}

/**
 * Whether this parent has already reviewed a contract. A review is one per
 * contract, so a screen that offers "Leave a review" per SESSION has to ask
 * first — otherwise every session after the first dead-ends in a 400.
 */
export function useContractReview(contractId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.contractReview(contractId ?? 'none'),
    queryFn: () => api.getContractReview(contractId as string),
    enabled: !!contractId,
  });
}

export function useConversations() {
  const api = useApi();
  return useQuery({ queryKey: qk.conversations, queryFn: () => api.listConversations() });
}

export function useMessages(contractId: string) {
  const api = useApi();
  return useQuery({
    queryKey: qk.messages(contractId),
    queryFn: () => api.listMessages(contractId),
    enabled: !!contractId,
    // Surface the other party's replies while the thread is open (paused in the
    // background). The masked server-side thread is the source of truth.
    refetchInterval: 8000,
  });
}

export function useNotifications() {
  const api = useApi();
  return useQuery({ queryKey: qk.notifications, queryFn: () => api.listNotifications() });
}

export function useDisputes() {
  const api = useApi();
  return useQuery({ queryKey: qk.disputes, queryFn: () => api.listMyDisputes() });
}

/** The concerns this user has raised about a child — their own history only. */
export function useMyWelfareReports() {
  const api = useApi();
  return useQuery({ queryKey: qk.welfareReports, queryFn: () => api.listMyWelfareReports() });
}

export function useProgressSummaries() {
  const api = useApi();
  return useQuery({ queryKey: qk.progressSummaries, queryFn: () => api.listProgressSummaries() });
}

export function useDispute(id: string | undefined) {
  const api = useApi();
  return useQuery({ queryKey: qk.dispute(id ?? ''), queryFn: () => api.getDispute(id as string), enabled: !!id });
}

export function useAmendments(contractId: string) {
  const api = useApi();
  return useQuery({
    queryKey: qk.amendments(contractId),
    queryFn: () => api.listAmendments(contractId),
    enabled: !!contractId,
  });
}

// --- parent hooks ---

export function useParentProfile() {
  const api = useApi();
  return useQuery({ queryKey: qk.parentProfile, queryFn: () => api.getParentProfile() });
}

export function useWards() {
  const api = useApi();
  return useQuery({ queryKey: qk.wards, queryFn: () => api.listWards() });
}

export function useTeacherSearch(query: import('@sua/shared').TeacherSearchQuery, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: qk.teacherSearch(query as Record<string, unknown>),
    queryFn: () => api.searchTeachers(query),
    enabled,
  });
}

export function useTeacher(id: string | undefined) {
  const api = useApi();
  return useQuery({ queryKey: qk.teacher(id ?? ''), queryFn: () => api.getTeacher(id as string), enabled: !!id });
}

export function useBookings() {
  const api = useApi();
  return useQuery({ queryKey: qk.bookings, queryFn: () => api.listBookings() });
}

export function useBooking(id: string | undefined) {
  const api = useApi();
  return useQuery({ queryKey: qk.booking(id ?? ''), queryFn: () => api.getBooking(id as string), enabled: !!id });
}

/**
 * Every live arrangement's billing state. Drives the "you owe X by Y" prompt —
 * a parent should never have to open each booking to find out what is due.
 */
export function useMyEscrow() {
  const api = useApi();
  return useQuery({ queryKey: qk.myEscrow, queryFn: () => api.listMyEscrow() });
}

/** Monthly billing state for a contract — both parties may read it. */
export function useContractEscrow(contractId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.contractEscrow(contractId ?? ''),
    queryFn: () => api.getContractEscrow(contractId as string),
    enabled: !!contractId,
  });
}

/** Whether a rolling arrangement is stopping after this month, and who chose it. */
export function useContractStop(contractId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.contractStop(contractId ?? ''),
    queryFn: () => api.getContractStop(contractId as string),
    enabled: !!contractId,
  });
}

/**
 * A published legal document — the current one, or an earlier `version`.
 * Public — works before sign-in.
 */
export function usePolicy(type: PolicyType | undefined, version?: string) {
  const api = useApi();
  return useQuery({
    queryKey: qk.policy(type ?? '', version),
    queryFn: () => api.getPolicy(type as PolicyType, version),
    enabled: !!type,
    staleTime: 60 * 60 * 1000, // legal text doesn't change mid-session
  });
}

/**
 * How to reach Sua. Public — this MUST resolve for a signed-out user, because
 * the commonest reason to need help is being unable to sign in.
 */
export function useSupport() {
  const api = useApi();
  return useQuery({
    queryKey: qk.support,
    queryFn: () => api.getSupportChannels(),
    staleTime: 60 * 60 * 1000, // contact details don't change mid-session
  });
}

/** Refunds Sua owes this parent. */
export function useMyRefunds() {
  const api = useApi();
  return useQuery({ queryKey: qk.refunds, queryFn: () => api.listMyRefunds() });
}

export function usePayments() {
  const api = useApi();
  return useQuery({ queryKey: qk.payments, queryFn: () => api.listMyPayments() });
}

/**
 * Where an in-person lesson happens, and the counterpart's number.
 *
 * Deliberately NOT prefetched anywhere: every tutor read is written to the
 * audit log, so the request is made when a tutor actually opens the card, not
 * speculatively on a list screen.
 */
export function useMeetingPoint(contractId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: qk.meetingPoint(contractId ?? ''),
    queryFn: () => api.getMeetingPoint(contractId as string),
    enabled: !!contractId,
  });
}

/**
 * Whether the signed-in user has accepted the currently published Terms and
 * Privacy Policy. The apps gate their launch on this.
 *
 * `staleTime: Infinity` on purpose — the published version cannot change
 * mid-session, and re-asking on every screen focus would put a legal gate in
 * front of someone who just accepted one.
 */
export function useConsentStatus(enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: qk.consentStatus,
    queryFn: () => api.getConsentStatus(),
    enabled,
    staleTime: Infinity,
  });
}
