import { useQuery } from '@tanstack/react-query';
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

export function useSessions() {
  const api = useApi();
  return useQuery({ queryKey: qk.sessions, queryFn: () => api.listSessions() });
}

export function useSession(id: string) {
  const api = useApi();
  return useQuery({ queryKey: qk.session(id), queryFn: () => api.getSession(id), enabled: !!id });
}

export function useWallet() {
  const api = useApi();
  return useQuery({ queryKey: qk.wallet, queryFn: () => api.getWallet() });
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

export function usePayments() {
  const api = useApi();
  return useQuery({ queryKey: qk.payments, queryFn: () => api.listMyPayments() });
}
