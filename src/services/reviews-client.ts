import type { ApiResponse } from "@/domain/types";
import { apiMutation, apiRequest } from "./http-client";

export type ReviewKind = "DELIVERY" | "HOLD_TIME";
export type ReviewStatus = "PENDING" | "APPROVED" | "REJECTED";
export type ReviewListScope = "assigned" | "requested" | "all";

export type ReviewRequestItem = {
  id: string;
  kind: ReviewKind;
  status: ReviewStatus;
  deliveryId: string | null;
  trayId: string | null;
  binderId: string | null;
  clockKey: string | null;
  subjectLabel: string;
  contextLabel: string | null;
  requestedBy: string;
  requesterName: string;
  reviewerUserId: string;
  reviewerName: string;
  remarks: string;
  decisionRemarks: string | null;
  decidedAt: string | null;
  createdAt: string;
  version: number;
};

export const reviewsClient = {
  listReviews(options?: {
    scope?: ReviewListScope;
    status?: ReviewStatus;
    deliveryId?: string;
  }): Promise<ApiResponse<{ items: ReviewRequestItem[] }>> {
    const params = new URLSearchParams();
    if (options?.scope) params.set("scope", options.scope);
    if (options?.status) params.set("status", options.status);
    if (options?.deliveryId) params.set("deliveryId", options.deliveryId);
    const qs = params.toString();
    return apiRequest<{ items: ReviewRequestItem[] }>(
      `/api/reviews${qs ? `?${qs}` : ""}`,
      undefined,
      "REVIEWS_FAILED",
    );
  },

  createReview(input: {
    kind: ReviewKind;
    deliveryId?: string;
    trayId?: string;
    clockKey?: string;
    reviewerUserId: string;
    remarks: string;
  }): Promise<ApiResponse<ReviewRequestItem>> {
    return apiMutation<ReviewRequestItem>("POST", "/api/reviews", input, "REVIEW_CREATE_FAILED");
  },

  decideReview(
    id: string,
    decision: "APPROVED" | "REJECTED",
    remarks?: string,
  ): Promise<ApiResponse<ReviewRequestItem>> {
    return apiMutation<ReviewRequestItem>(
      "POST",
      `/api/reviews/${encodeURIComponent(id)}/decision`,
      { decision, ...(remarks ? { remarks } : {}) },
      "REVIEW_DECIDE_FAILED",
    );
  },
};
