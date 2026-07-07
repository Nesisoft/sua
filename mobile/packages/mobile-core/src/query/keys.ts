/** Central query-key factory so invalidation stays consistent across screens. */
export const qk = {
  profile: ['teacher', 'profile'] as const,
  status: ['teacher', 'status'] as const,
  subjects: ['catalog', 'subjects'] as const,
  sessions: ['sessions'] as const,
  session: (id: string) => ['sessions', id] as const,
  wallet: ['wallet'] as const,
  payouts: ['wallet', 'payouts'] as const,
  payoutPreference: ['wallet', 'payout-preference'] as const,
  conversations: ['conversations'] as const,
  messages: (contractId: string) => ['messages', contractId] as const,
  notifications: ['notifications'] as const,
  amendments: (contractId: string) => ['amendments', contractId] as const,
  reviews: (teacherId: string) => ['teacher', teacherId, 'reviews'] as const,
  dataExport: ['me', 'data-export'] as const,
  // parent
  parentProfile: ['parent', 'profile'] as const,
  wards: ['parent', 'wards'] as const,
  teacherSearch: (query: Record<string, unknown>) => ['teachers', 'search', query] as const,
  teacher: (id: string) => ['teachers', id] as const,
  bookings: ['bookings'] as const,
  booking: (id: string) => ['bookings', id] as const,
};
