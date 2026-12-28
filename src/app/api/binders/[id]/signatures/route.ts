import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../../lib/auth/require-session";
import { hasAuthPermission, hodScopeDepartmentId } from "../../../../../../lib/auth/user";
import { errorResponse } from "../../../../../../lib/auth/admin-api";
import { getBinderSignatures, getBinderSignRouteStatus } from "../../../../../../lib/signatures";
import { prisma } from "../../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;
  if (!hasAuthPermission(auth.session.user, "binder.view")) {
    return errorResponse(403, "PERMISSION_DENIED", "The binder.view permission is required.");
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

  const [signatures, route] = await Promise.all([
    getBinderSignatures(prisma, id),
    getBinderSignRouteStatus(prisma, id),
  ]);
  return NextResponse.json(
    { ok: true, data: { signatures, route } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
