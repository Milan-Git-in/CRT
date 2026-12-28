import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { requireSession } from "../../../../../lib/auth/require-session";
import {
  autoSnapshotIntervalMs,
  createSnapshot,
  listSnapshots,
} from "../../../../../lib/backups";
import { prisma } from "../../../../../lib/prisma";
import { withTx } from "../../../../../lib/db/tx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lazily maintain the auto-snapshot cadence (SPEC R12). */
async function maybeAutoSnapshot(): Promise<void> {
  const intervalMs = autoSnapshotIntervalMs();
  const latest = await prisma.backupSnapshot.findFirst({
    where: { type: "AUTO" },
    orderBy: { at: "desc" },
    select: { at: true },
  });
  if (latest && Date.now() - latest.at.getTime() < intervalMs) return;
  // Run inside one transaction so the snapshot is consistent, with the same
  // role-default relaxations as the manual path (long scans + big INSERT).
  await withTx(async (tx) => {
    await tx.$executeRaw`SET LOCAL statement_timeout = '0'`;
    await tx.$executeRaw`SET LOCAL idle_in_transaction_session_timeout = '600s'`;
    await createSnapshot(tx, "AUTO", null);
  }, { timeout: 300_000, maxWait: 15_000 });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request, "backup.manage");
  if (!auth.ok) return auth.response;

  // Fire-and-forget: snapshot collection can take minutes on large datasets
  // and must not block the snapshot list response.
  void maybeAutoSnapshot().catch(() => undefined);
  const snapshots = await listSnapshots(prisma, 100);
  return NextResponse.json(
    { ok: true, data: { snapshots, autoIntervalMinutes: autoSnapshotIntervalMs() / 60_000 } },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "backup.manage");
  if (!guard.ok) return guard.response;

  const result = await runIdempotentMutation(
    guard.context,
    "backup.create",
    {},
    async (tx) => {
      // Snapshot collection is a long read-only scan followed by one large
      // INSERT. The app_rw role defaults (statement_timeout=15s,
      // idle_in_transaction_session_timeout=30s) kill both, so relax them
      // for this transaction only.
      await tx.$executeRaw`SET LOCAL statement_timeout = '0'`;
      await tx.$executeRaw`SET LOCAL idle_in_transaction_session_timeout = '600s'`;
      const snapshot = await createSnapshot(tx, "MANUAL", guard.context.actor.userId);
      const { payload: _payload, ...meta } = snapshot;
      return { status: 201, body: meta as never };
    },
    // Snapshot collection reads every business table; the default 10s
    // interactive-transaction timeout is too small once MovementEvent grows.
    { timeout: 300_000, maxWait: 15_000 },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
