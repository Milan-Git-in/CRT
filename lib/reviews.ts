import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient, ReviewKind, ReviewStatus } from "@prisma/client";
import { appendAuthAudit } from "./auth/audit";
import type { AuthUserDto } from "./auth/user";
import { findClockForTray, parseClockKey } from "./monitoring/holdclocks";

type DbClient = PrismaClient | Prisma.TransactionClient;

export class ReviewValidationError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type ReviewRequestDto = {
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

const REVIEW_INCLUDE = {
  requester: { select: { userId: true, fullName: true } },
  reviewer: { select: { userId: true, fullName: true } },
} satisfies Prisma.ReviewRequestInclude;

type ReviewRow = Prisma.ReviewRequestGetPayload<{ include: typeof REVIEW_INCLUDE }>;

function toDto(row: ReviewRow): ReviewRequestDto {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    deliveryId: row.deliveryId,
    trayId: row.trayId,
    binderId: row.binderId,
    clockKey: row.clockKey,
    subjectLabel: row.subjectLabel,
    contextLabel: row.contextLabel,
    requestedBy: row.requester.userId,
    requesterName: row.requester.fullName,
    reviewerUserId: row.reviewer.userId,
    reviewerName: row.reviewer.fullName,
    remarks: row.remarks,
    decisionRemarks: row.decisionRemarks,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    version: row.version,
  };
}

/** Reviewers must be ACTIVE users holding the QA or HOD role. */
async function assertEligibleReviewer(db: DbClient, userId: string): Promise<{ userId: string; fullName: string }> {
  const reviewer = await db.appUser.findFirst({
    where: {
      userId,
      status: "ACTIVE",
      groupMemberships: {
        some: { group: { active: true, role: { in: ["QA", "HOD"] } } },
      },
    },
    select: { userId: true, fullName: true },
  });
  if (!reviewer) {
    throw new ReviewValidationError(
      400,
      "REVIEWER_INELIGIBLE",
      "The selected reviewer must be an active user with the QA or HOD role.",
    );
  }
  return reviewer;
}

export type CreateReviewInput =
  | {
      kind: "DELIVERY";
      deliveryId: string;
      reviewerUserId: string;
      remarks: string;
    }
  | {
      kind: "HOLD_TIME";
      trayId: string;
      clockKey: string;
      reviewerUserId: string;
      remarks: string;
    };

/**
 * Raise a post-action review request (SPEC-style QA/HOD oversight).
 * Runs inside the caller's idempotent transaction.
 */
export async function createReviewRequest(
  tx: Prisma.TransactionClient,
  actor: AuthUserDto,
  input: CreateReviewInput,
): Promise<ReviewRequestDto> {
  if (!actor.roles.includes("INITIATOR") && !actor.roles.includes("ADMIN")) {
    throw new ReviewValidationError(403, "FORBIDDEN", "Only initiators or admins can request a review.");
  }
  const remarks = typeof input.remarks === "string" ? input.remarks.trim() : "";
  if (remarks.length < 5 || remarks.length > 2_000) {
    throw new ReviewValidationError(400, "VALIDATION_ERROR", "Review remarks of 5-2000 characters are required.");
  }
  const reviewerUserId = typeof input.reviewerUserId === "string" ? input.reviewerUserId.trim() : "";
  if (!reviewerUserId || reviewerUserId.length > 255) {
    throw new ReviewValidationError(400, "VALIDATION_ERROR", "A reviewer is required.");
  }
  await assertEligibleReviewer(tx, reviewerUserId);

  let subject: {
    deliveryId?: string;
    trayId?: string;
    binderId?: string;
    clockKey?: string;
    subjectLabel: string;
    contextLabel: string | null;
    openKey: string;
  };

  if (input.kind === "DELIVERY") {
    const delivery = await tx.delivery.findUnique({
      where: { id: input.deliveryId },
      select: {
        id: true,
        code: true,
        status: true,
        _count: { select: { items: true } },
      },
    });
    if (!delivery) {
      throw new ReviewValidationError(404, "NOT_FOUND", "Delivery not found.");
    }
    subject = {
      deliveryId: delivery.id,
      subjectLabel: `Delivery ${delivery.code}`,
      contextLabel: `${delivery._count.items} item(s) · ${delivery.status}`,
      openKey: `DELIVERY:${delivery.id}`,
    };
  } else {
    const parts = parseClockKey(input.clockKey);
    if (!parts) {
      throw new ReviewValidationError(400, "VALIDATION_ERROR", "clockKey is malformed.");
    }
    const [tray, clock] = await Promise.all([
      tx.productTray.findUnique({
        where: { id: input.trayId },
        select: {
          trayNumber: true,
          binderId: true,
          binder: { select: { productName: true, lotNo: true, batchNo: true } },
        },
      }),
      findClockForTray(tx, input.trayId, parts.ruleId, parts.startedAtMs),
    ]);
    if (!tray || !clock) {
      throw new ReviewValidationError(404, "NOT_FOUND", "Hold clock not found.");
    }
    if (clock.level !== "EXCEEDED") {
      throw new ReviewValidationError(
        409,
        "NOT_EXCEEDED",
        "Only hold clocks currently EXCEEDED their limit can be sent for review.",
      );
    }
    subject = {
      trayId: input.trayId,
      binderId: tray.binderId,
      clockKey: input.clockKey,
      subjectLabel: `${tray.binder.productName} · Lot ${tray.binder.lotNo} · Batch ${tray.binder.batchNo}`,
      contextLabel: `Tray ${tray.trayNumber} · ${clock.ruleName ?? parts.ruleId} · ${Math.round(clock.percent)}% of limit · EXCEEDED`,
      openKey: `HOLD_TIME:${input.clockKey}`,
    };
  }

  const created = await tx.reviewRequest
    .create({
      data: {
        id: randomUUID(),
        kind: input.kind,
        status: "PENDING",
        openKey: subject.openKey,
        deliveryId: subject.deliveryId ?? null,
        trayId: subject.trayId ?? null,
        binderId: subject.binderId ?? null,
        clockKey: subject.clockKey ?? null,
        subjectLabel: subject.subjectLabel,
        contextLabel: subject.contextLabel,
        requestedBy: actor.userId,
        reviewerUserId,
        remarks,
      },
      include: REVIEW_INCLUDE,
    })
    .catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ReviewValidationError(
          409,
          "REVIEW_ALREADY_PENDING",
          "A pending review already exists for this item.",
        );
      }
      throw error;
    });

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: "REVIEW_REQUESTED",
    entityType: "REVIEW_REQUEST",
    entityId: created.id,
    newValue: {
      kind: input.kind,
      subjectLabel: subject.subjectLabel,
      reviewerUserId,
      deliveryId: subject.deliveryId ?? null,
      trayId: subject.trayId ?? null,
      clockKey: subject.clockKey ?? null,
    } as unknown as Prisma.InputJsonValue,
    reason: remarks,
  });

  return toDto(created);
}

export type ReviewListScope = "assigned" | "requested" | "all";

/**
 * List review requests. `assigned` → reviews waiting on / decided by me;
 * `requested` → reviews I raised; `all` → everything (QA/ADMIN oversight).
 * Ordered for triage: PENDING first (oldest first), then decided newest-first.
 */
export async function listReviewRequests(
  db: DbClient,
  actor: AuthUserDto,
  options: { scope: ReviewListScope; deliveryId?: string; status?: ReviewStatus; limit?: number },
): Promise<ReviewRequestDto[]> {
  const where: Prisma.ReviewRequestWhereInput = {};
  if (options.deliveryId) where.deliveryId = options.deliveryId;
  if (options.status) where.status = options.status;

  if (options.scope === "assigned") {
    where.reviewerUserId = actor.userId;
  } else if (options.scope === "requested") {
    where.requestedBy = actor.userId;
  } else {
    const canSeeAll = actor.roles.includes("QA") || actor.roles.includes("ADMIN");
    if (!canSeeAll) {
      where.OR = [{ reviewerUserId: actor.userId }, { requestedBy: actor.userId }];
    }
  }

  const rows = await db.reviewRequest.findMany({
    where,
    include: REVIEW_INCLUDE,
    orderBy: [{ status: "asc" }, { createdAt: "asc" }],
    take: Math.min(options.limit ?? 200, 500),
  });

  return rows
    .map(toDto)
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "PENDING" ? -1 : 1;
      if (a.status === "PENDING") return Date.parse(a.createdAt) - Date.parse(b.createdAt);
      return Date.parse(b.decidedAt ?? b.createdAt) - Date.parse(a.decidedAt ?? a.createdAt);
    });
}

/**
 * Approve or reject a pending review. Only the assigned reviewer (holding a
 * QA or HOD role) may decide. Runs inside the caller's idempotent transaction.
 */
export async function decideReviewRequest(
  tx: Prisma.TransactionClient,
  actor: AuthUserDto,
  id: string,
  decision: "APPROVED" | "REJECTED",
  remarks: string,
): Promise<ReviewRequestDto> {
  const trimmed = typeof remarks === "string" ? remarks.trim() : "";
  if (decision === "REJECTED" && trimmed.length < 3) {
    throw new ReviewValidationError(400, "VALIDATION_ERROR", "Remarks of at least 3 characters are required to reject a review.");
  }
  if (trimmed.length > 2_000) {
    throw new ReviewValidationError(400, "VALIDATION_ERROR", "Remarks must be 2000 characters or fewer.");
  }
  if (!actor.roles.includes("QA") && !actor.roles.includes("HOD")) {
    throw new ReviewValidationError(403, "FORBIDDEN", "Only QA or HOD reviewers can decide a review.");
  }

  const existing = await tx.reviewRequest.findUnique({
    where: { id },
    include: REVIEW_INCLUDE,
  });
  if (!existing) {
    throw new ReviewValidationError(404, "NOT_FOUND", "Review request not found.");
  }
  if (existing.status !== "PENDING") {
    throw new ReviewValidationError(409, "ALREADY_DECIDED", "This review has already been decided.");
  }
  if (existing.reviewerUserId !== actor.userId) {
    throw new ReviewValidationError(403, "FORBIDDEN", "This review is assigned to a different reviewer.");
  }

  const decidedAt = new Date();
  const updated = await tx.reviewRequest.update({
    where: { id: existing.id },
    data: {
      status: decision,
      decisionRemarks: trimmed || null,
      decidedAt,
      openKey: null,
      version: { increment: 1 },
    },
    include: REVIEW_INCLUDE,
  });

  await appendAuthAudit(tx, {
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    action: decision === "APPROVED" ? "REVIEW_APPROVED" : "REVIEW_REJECTED",
    entityType: "REVIEW_REQUEST",
    entityId: existing.id,
    newValue: {
      kind: existing.kind,
      subjectLabel: existing.subjectLabel,
      requestedBy: existing.requestedBy,
      reviewerUserId: existing.reviewerUserId,
      decision,
      decidedAt: decidedAt.toISOString(),
    } as unknown as Prisma.InputJsonValue,
    reason: trimmed || `Review ${decision.toLowerCase()} without remarks`,
  });

  return toDto(updated);
}
