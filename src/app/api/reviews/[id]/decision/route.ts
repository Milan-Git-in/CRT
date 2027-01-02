import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../lib/auth/admin-api";
import { decideReviewRequest, ReviewValidationError } from "../../../../../../lib/reviews";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { id } = await params;
  const guard = await authorizeAdminMutation(request);
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 4_096);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const decision = body.decision === "APPROVED" || body.decision === "REJECTED" ? body.decision : null;
  if (!decision) {
    return errorResponse(400, "VALIDATION_ERROR", "decision must be APPROVED or REJECTED.");
  }
  const remarks = typeof body.remarks === "string" ? body.remarks : "";

  const result = await runIdempotentMutation(
    guard.context,
    "reviews.decide",
    { id: id, ...body },
    async (tx) => {
      try {
        const review = await decideReviewRequest(tx, guard.context.actor, id, decision, remarks);
        return { status: 200, body: review as never };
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
