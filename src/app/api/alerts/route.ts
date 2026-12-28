import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../lib/auth/require-session";
import { getAlerts } from "../../../../lib/monitoring/holdclocks";
import { prisma } from "../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The full alert set is unbounded (one per WARNING/EXCEEDED clock). The UI only
// needs the severity-sorted head of the list plus the true total for badges;
// returning thousands of rows made this the largest JSON payload in the app.
const ALERTS_LIMIT = 2_000;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const actor = auth.session.user;
  const departmentId =
    actor.roles.includes("HOD") && !actor.roles.includes("ADMIN")
      ? actor.departmentId
      : undefined;

  const { alerts, truncated } = await getAlerts(prisma, { departmentId });
  const total = alerts.length;
  const page = alerts.slice(0, ALERTS_LIMIT);
  return NextResponse.json(
    {
      ok: true,
      data: {
        alerts: page,
        total,
        truncated: truncated || total > page.length,
        generatedAt: new Date().toISOString(),
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
