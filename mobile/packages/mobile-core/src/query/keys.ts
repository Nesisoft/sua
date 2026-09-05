/** Central query-key factory so invalidation stays consistent across screens. */
export const qk = {
  profile: ['teacher', 'profile'] as const,
  status: ['teacher', 'status'] as const,
  availabilityWindows: ['teacher', 'availability-windows'] as const,
  subjects: ['catalog', 'subjects'] as const,
  feeRules: ['catalog', 'fee-rules'] as const,
  levels: ['catalog', 'levels'] as const,
  pricingBands: ['catalog', 'pricing-bands'] as const,
  sessions: ['sessions'] as const,
  session: (id: string) => ['sessions', id] as const,
  wallet: ['wallet'] as const,
  earnings: ['wallet', 'earnings'] as const,
  payouts: ['wallet', 'payouts'] as const,
  payoutPreference: ['wallet', 'payout-preference'] as const,
  conversations: ['conversations'] as const,
  messages: (contractId: string) => ['messages', contractId] as const,
  notifications: ['notifications'] as const,
  progressSummaries: ['progress-summaries'] as const,
  amendments: (contractId: string) => ['amendments', contractId] as const,
  reviews: (teacherId: string) => ['teacher', teacherId, 'reviews'] as const,
  disputes: ['disputes'] as const,
  dispute: (id: string) => ['disputes', id] as const,
  dataExport: ['me', 'data-export'] as const,
  // parent
  parentProfile: ['parent', 'profile'] as const,
  wards: ['parent', 'wards'] as const,
  teacherSearch: (query: Record<string, unknown>) => ['teachers', 'search', query] as const,
  teacher: (id: string) => ['teachers', id] as const,
  policy: (type: string) => ['policies', type] as const,
  bookings: ['bookings'] as const,
  booking: (id: string) => ['bookings', id] as const,
  // Under the wallet prefix so a funding/settlement invalidation refreshes it too.
  // Under the ['wallet'] prefix, so funding a month refreshes both this and the
  // per-contract read with one invalidation.
  myEscrow: ['wallet', 'escrow', 'me'] as const,
  contractEscrow: (contractId: string) => ['wallet', 'escrow', contractId] as const,
  payments: ['payments'] as const,
};
