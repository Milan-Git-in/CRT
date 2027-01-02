import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../lib/auth/admin-api";
import { requireSession } from "../../../../lib/auth/require-session";
import { prisma } from "../../../../lib/prisma";
import {
  createReviewRequest,
  listReviewRequests,
  ReviewValidationError,
  type CreateReviewInput,
  type ReviewListScope,
} from "../../../../lib/reviews";
import type { ReviewStatus } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SCOPES: ReviewListScope[] = ["assigned", "requested", "all"];
const STATUSES: ReviewStatus[] = ["PENDING", "APPROVED", "REJECTED"];

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const scopeParam = url.searchParams.get("scope") ?? "";
  const scope: ReviewListScope = SCOPES.includes(scopeParam as ReviewListScope)
    ? (scopeParam as ReviewListScope)
    : "requested";
  const statusParam = url.searchParams.get("status") ?? "";
  const status = STATUSES.includes(statusParam as ReviewStatus)
    ? (statusParam as ReviewStatus)
    : undefined;
  const deliveryId = url.searchParams.get("deliveryId")?.slice(0, 255) || undefined;

  const items = await listReviewRequests(prisma, auth.session.user, {
    scope,
    ...(status ? { status } : {}),
    ...(deliveryId ? { deliveryId } : {}),
  });
  return NextResponse.json(
    { ok: true, data: { items, generatedAt: new Date().toISOString() } },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request);
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 8_192);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const kind = body.kind === "DELIVERY" || body.kind === "HOLD_TIME" ? body.kind : null;
  if (!kind) {
    return errorResponse(400, "VALIDATION_ERROR", "kind must be DELIVERY or HOLD_TIME.");
  }

  const input: CreateReviewInput =
    kind === "DELIVERY"
      ? {
          kind,
          deliveryId: typeof body.deliveryId === "string" ? body.deliveryId : "",
          reviewerUserId: typeof body.reviewerUserId === "string" ? body.reviewerUserId : "",
          remarks: typeof body.remarks === "string" ? body.remarks : "",
        }
      : {
          kind,
          trayId: typeof body.trayId === "string" ? body.trayId : "",
          clockKey: typeof body.clockKey === "string" ? body.clockKey : "",
          reviewerUserId: typeof body.reviewerUserId === "string" ? body.reviewerUserId : "",
          remarks: typeof body.remarks === "string" ? body.remarks : "",
        };
  if (isRecord(body) && Object.keys(body).length > 12) {
    return errorResponse(400, "VALIDATION_ERROR", "Unexpected fields in request body.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "reviews.create",
    body,
    async (tx) => {
      try {
        const review = await createReviewRequest(tx, guard.context.actor, input);
        return { status: 201, body: review as never };
      } catch (error) {
        if (error instanceof ReviewValidationError) {
          return { status: error.statusCode, body: { error: { code: error.code, message: error.message } } };
        }
        throw error;
      }
    },
  );
  return result instanceof NextResponse ? result : mutationResponse(result);
}
