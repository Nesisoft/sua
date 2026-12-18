/**
 * Reviews (Phase 5): verified reputation tied to a real contract. A parent may
 * review once the contract has at least one verified session; one review per
 * contract (schema UNIQUE(contract_id, parent_id)). Published reviews feed the
 * teacher's denormalised `rating_avg` used by discovery.
 */

export interface ReviewDto {
  id: string;
  contractId: string;
  parentId: string;
  teacherId: string;
  rating: number; // 1–5
  comment: string | null;
  isPublished: boolean;
  createdAt: string;
}

/**
 * This parent's own review of a contract — WRAPPED, never a bare `ReviewDto |
 * null`.
 *
 * A Nest handler returning `null` sends HTTP 200 with a completely empty body,
 * and a client that runs `res.json()` on any non-204 (both of Sua's do) throws
 * `Unexpected end of JSON input` on it. That would fail for exactly the common
 * case — a parent who has not reviewed yet — so the answer is always an object.
 */
export interface ContractReviewResponse {
  review: ReviewDto | null;
}

export interface SubmitReviewRequest {
  rating: number; // 1–5
  comment?: string;
}

export interface TeacherReviewsResponse {
  teacherId: string;
  ratingAvg: number | null;
  count: number;
  reviews: ReviewDto[];
}

/**
 * Reporting a review (Apple guideline 1.2: users can report content other users
 * post, and the developer acts on it).
 *
 * The reasons mirror Terms §10, which already says a review "must be honest and
 * about the teaching" and that Sua "may remove a review that is abusive,
 * defamatory, or contains personal information". A report carries a reason
 * only, no free text: the reviewer can read the review itself, and a typed note
 * would be a second copy of whatever the review says that nothing erases.
 */
export const REVIEW_REPORT_REASONS = [
  'abusive',
  'personal_details',
  'not_genuine',
  'spam',
  'other',
] as const;
export type ReviewReportReason = (typeof REVIEW_REPORT_REASONS)[number];

export const REVIEW_REPORT_REASON_LABELS: Record<ReviewReportReason, string> = {
  abusive: 'Offensive or abusive',
  personal_details: "Shares someone's personal details",
  not_genuine: 'Untrue, or not about a real lesson',
  spam: 'Spam or advertising',
  other: 'Something else',
};

export interface ReportReviewRequest {
  reason: ReviewReportReason;
}

export interface ReportReviewResponse {
  /** False when this person had already reported it and Sua has not decided yet. */
  reported: boolean;
}

/**
 * What an admin does with a review. `keep` leaves it up and closes the reports
 * against it; `hide` takes it off the tutor's profile; `unhide` puts a hidden one
 * back. A review is never deleted: hiding keeps the record.
 */
export const REVIEW_MODERATION_ACTIONS = ['keep', 'hide', 'unhide'] as const;
export type ReviewModerationAction = (typeof REVIEW_MODERATION_ACTIONS)[number];

export interface ModerateReviewRequest {
  /** Why — at least 10 characters. Kept in the audit log, never shown to users. */
  reason: string;
}

/** Which reviews the console lists. */
export const ADMIN_REVIEW_FILTERS = ['reported', 'hidden', 'all'] as const;
export type AdminReviewFilter = (typeof ADMIN_REVIEW_FILTERS)[number];

export interface AdminReviewReportDto {
  reporterId: string;
  reporterName: string | null;
  reporterRole: 'parent' | 'teacher' | null;
  reason: ReviewReportReason;
  reportedAt: string;
}

export interface AdminReviewDecisionDto {
  action: ReviewModerationAction;
  reason: string | null;
  byName: string | null;
  at: string;
}

export interface AdminReviewDto {
  id: string;
  contractId: string;
  rating: number;
  comment: string | null;
  isPublished: boolean;
  createdAt: string;
  teacherId: string;
  teacherName: string | null;
  parentId: string;
  parentName: string | null;
  /** Reports made since the last decision — the ones still waiting on Sua. */
  openReports: AdminReviewReportDto[];
  /** The latest keep / hide / unhide, if any. */
  lastDecision: AdminReviewDecisionDto | null;
}
