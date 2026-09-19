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
