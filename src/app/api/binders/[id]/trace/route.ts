import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "../../../../../../lib/auth/admin-api";
import { requireSession } from "../../../../../../lib/auth/require-session";
import { hasAuthPermission, hodScopeDepartmentId } from "../../../../../../lib/auth/user";
import { BinderValidationError, getBinderTraceById } from "../../../../../../lib/binders/binders";
import { prisma } from "../../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  if (
    !hasAuthPermission(auth.session.user, "binder.view")
    && !hasAuthPermission(auth.session.user, "movement.perform")
  ) {
    return errorResponse(403, "PERMISSION_DENIED", "The binder.view or movement.perform permission is required.");
  }

  const { id } = await context.params;
  if (!id) {
    return errorResponse(400, "INVALID_BINDER_ID", "Binder ID is required.");
  }

  const departmentId = hodScopeDepartmentId(auth.session.user);
  if (departmentId) {
    const binder = await prisma.binder.findUnique({
      where: { id },
      select: { departmentId: true },
    });
    if (!binder || binder.departmentId !== departmentId) {
      return errorResponse(404, "NOT_FOUND", `Binder ${id} not found.`);
    }
  }

  try {
    const data = await getBinderTraceById(prisma, id);
    return NextResponse.json({ ok: true, data }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof BinderValidationError) {
      return errorResponse(error.statusCode, error.code, error.message);
    }
    throw error;
  }
}
