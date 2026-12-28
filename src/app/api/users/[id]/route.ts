import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "../../../../../lib/auth/admin-api";
import { requireSession } from "../../../../../lib/auth/require-session";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Public (authenticated) user profile — lets any signed-in user look up
 * who performed a movement/audit action. Contact details are only exposed
 * once verified.
 */
export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const user = await prisma.appUser.findFirst({
    where: { OR: [{ id }, { userId: id }] },
    select: {
      id: true,
      userId: true,
      fullName: true,
      status: true,
      lastLoginAt: true,
      department: { select: { id: true, code: true, name: true } },
      groupMemberships: {
        where: { group: { active: true } },
        select: { group: { select: { name: true, role: true } } },
      },
      email: true,
      emailVerifiedAt: true,
      phone: true,
      phoneVerifiedAt: true,
    },
  });
  if (!user) {
    return errorResponse(404, "NOT_FOUND", "User not found.");
  }

  return NextResponse.json({
    ok: true,
    data: {
      id: user.id,
      userId: user.userId,
      fullName: user.fullName,
      status: user.status,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      department: user.department,
      groups: user.groupMemberships.map((m) => m.group),
      email: user.emailVerifiedAt ? user.email : null,
      phone: user.phoneVerifiedAt ? user.phone : null,
    },
  }, { headers: { "Cache-Control": "no-store" } });
}
