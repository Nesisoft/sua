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
