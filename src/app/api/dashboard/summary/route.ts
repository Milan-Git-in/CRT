import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "../../../../../lib/auth/require-session";
import { prisma } from "../../../../../lib/prisma";
import { computeAllHoldClocks } from "../../../../../lib/monitoring/holdclocks";
import type { HoldLevel } from "../../../../../src/domain/types";
import type { AppRole, Prisma } from "@prisma/client";

const worstOf = (levels: HoldLevel[]): HoldLevel =>
  levels.includes("EXCEEDED") ? "EXCEEDED" : levels.includes("WARNING") ? "WARNING" : "OK";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FEED_LIMIT = 50;
const LEVEL_RANK: Record<HoldLevel, number> = { OK: 0, WARNING: 1, EXCEEDED: 2 };
const KIND_ROOM_ORDER: Record<string, number> = { START: 0, STORAGE: 1, PROCESS: 2, CORRIDOR: 3, END: 4 };

// The summary fans out to ~9 queries plus the hold-clock computation; under
// concurrent dashboard load it dominated request latency. Responses are pure
// reads scoped by (feedRole, actor), so a short TTL collapses repeated work.
// Open hold clocks still re-age inside computeAllHoldClocks on every call.
const SUMMARY_CACHE_TTL_MS = 5_000;
const SUMMARY_CACHE_MAX_ENTRIES = 200;

interface SummaryCacheEntry {
  expiresAt: number;
  data: unknown;
  pending?: Promise<unknown>;
}

const summaryCache = new Map<string, SummaryCacheEntry>();

/**
 * Event-feed scope implied by the caller's active role:
 *  - QA     → every movement event
 *  - HOD    → only events recorded by users holding the ADMIN role
 *  - ADMIN / INITIATOR → only the caller's own events
 * An optional `actor` param narrows within that scope (ANDed, so it can
 * never widen past what the role allows).
 */
function eventScopeWhere(role: AppRole, userId: string, actor?: string): Prisma.MovementEventWhereInput {
  const scope: Prisma.MovementEventWhereInput =
    role === "QA"
      ? {}
      : role === "HOD"
        ? { actor: { groupMemberships: { some: { group: { role: "ADMIN", active: true } } } } }
        : { actorUserId: userId };
  if (actor) {
    return { AND: [scope, { actorUserId: actor }] };
  }
  return scope;
}

/**
 * GET /api/dashboard/summary — single-glance operational snapshot for the
 * initiator floor board: inventory split (cold room vs elsewhere), today's
 * movement counts, and the latest chain-of-custody events.
 * Read-only aggregate; hold-clock detail stays on the movement-hold-time report.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const requestedRole = request.nextUrl.searchParams.get("role")?.trim() as AppRole | null;
  const actorFilter = request.nextUrl.searchParams.get("actor")?.trim() || undefined;
  const feedRole =
    requestedRole && auth.session.user.roles.includes(requestedRole)
      ? requestedRole
      : auth.session.user.roles[0] ?? "INITIATOR";

  const cacheKey = `${auth.session.user.userId}|${feedRole}|${actorFilter ?? ""}`;
  const now = Date.now();
  const cached = summaryCache.get(cacheKey);
  if (cached?.pending) {
    return summaryJson(await cached.pending);
  }
  if (cached && cached.expiresAt > now) {
    return summaryJson(cached.data);
  }
  if (summaryCache.size >= SUMMARY_CACHE_MAX_ENTRIES) {
    summaryCache.forEach((entry, key) => {
      if (entry.expiresAt <= now) summaryCache.delete(key);
    });
    if (summaryCache.size >= SUMMARY_CACHE_MAX_ENTRIES) summaryCache.clear();
  }

  const entry: SummaryCacheEntry = { expiresAt: 0, data: null };
  entry.pending = loadSummary(feedRole, actorFilter, auth.session.user.userId)
    .then((data) => {
      entry.data = data;
      entry.expiresAt = Date.now() + SUMMARY_CACHE_TTL_MS;
      entry.pending = undefined;
      return data;
    })
    .catch((error) => {
      if (summaryCache.get(cacheKey) === entry) summaryCache.delete(cacheKey);
      throw error;
    });
  summaryCache.set(cacheKey, entry);
  return summaryJson(await entry.pending);
}

function summaryJson(data: unknown): NextResponse {
  return NextResponse.json(
    { ok: true, data },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function loadSummary(
  feedRole: AppRole,
  actorFilter: string | undefined,
  userId: string,
): Promise<unknown> {
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const eventWhere = eventScopeWhere(feedRole, userId, actorFilter);

  const [
    batchCount,
    trayCount,
    coldRoomTrayCount,
    movementsToday,
    movementMix,
    recentEvents,
    hourlyMovements,
    trayRows,
    clockComputation,
  ] = await Promise.all([
    prisma.binder.count(),
    prisma.productTray.count(),
    prisma.productTray.count({
      where: { location: { code: { startsWith: "CR-" } } },
    }),
    prisma.movementEvent.count({ where: { at: { gte: dayStart } } }),
    prisma.movementEvent.groupBy({
      by: ["type"],
      where: { at: { gte: dayStart } },
      _count: { _all: true },
    }),
    prisma.movementEvent.findMany({
      where: eventWhere,
      orderBy: [{ at: "desc" }, { id: "desc" }],
      take: FEED_LIMIT,
      select: {
        id: true,
        type: true,
        remarks: true,
        at: true,
        actorUserId: true,
        trayId: true,
        fromSnapshot: true,
        toSnapshot: true,
        locationName: true,
        actor: { select: { fullName: true } },
        binder: { select: { productName: true, lotNo: true, batchNo: true } },
      },
    }),
    prisma.$queryRaw<{ hour: Date; count: bigint }[]>`
      SELECT date_trunc('hour', "at") AS hour, COUNT(*)::bigint AS count
      FROM "MovementEvent"
      WHERE "at" >= ${dayStart}
      GROUP BY 1
      ORDER BY 1
    `,
    prisma.productTray.findMany({
      select: {
        id: true,
        stageId: true,
        locationId: true,
        stage: { select: { id: true, name: true, kind: true, order: true } },
        location: { select: { id: true, name: true, code: true, type: true } },
      },
    }),
    computeAllHoldClocks(prisma),
  ]);

  // ── Room occupancy: group trays into physical/logical zones ──
  // STORAGE-kind stages split by actual location (CR-01, CR-02…); every other
  // stage maps to a single room named after the stage.
  const trayRoomKey = new Map<string, string>();
  const roomMap = new Map<
    string,
    { key: string; label: string; kindRank: number; stageOrder: number; count: number; levels: HoldLevel[] }
  >();
  for (const tray of trayRows) {
    const isStorage = tray.stage?.kind === "STORAGE";
    const key = isStorage ? `loc:${tray.locationId ?? "unassigned"}` : `stage:${tray.stageId}`;
    trayRoomKey.set(tray.id, key);
    let room = roomMap.get(key);
    if (!room) {
      room = {
        key,
        label: isStorage
          ? tray.location?.name ?? "Cold storage — unassigned"
          : tray.stage?.name ?? tray.stageId,
        kindRank: KIND_ROOM_ORDER[tray.stage?.kind ?? "PROCESS"] ?? 2,
        stageOrder: tray.stage?.order ?? 99,
        count: 0,
        levels: [],
      };
      roomMap.set(key, room);
    }
    room.count += 1;
  }

  // Worst OPEN-clock level per room and per stage (live floor health).
  const stageLevels = new Map<string, HoldLevel[]>();
  for (const clock of clockComputation.clocks) {
    if (!clock.open) continue;
    const roomKey = trayRoomKey.get(clock.trayId);
    if (roomKey) roomMap.get(roomKey)?.levels.push(clock.level);
    if (clock.stageId) {
      const list = stageLevels.get(clock.stageId) ?? [];
      list.push(clock.level);
      stageLevels.set(clock.stageId, list);
    }
  }
  const rooms = Array.from(roomMap.values())
    .map((room) => ({
      key: room.key,
      label: room.label,
      count: room.count,
      level: worstOf(room.levels),
    }))
    .sort((a, b) => {
      const ra = roomMap.get(a.key)!;
      const rb = roomMap.get(b.key)!;
      return ra.kindRank - rb.kindRank || ra.stageOrder - rb.stageOrder || a.label.localeCompare(b.label);
    });
  const stageHealth = Object.fromEntries(
    Array.from(stageLevels.entries()).map(([stageId, levels]) => [
      stageId,
      worstOf(levels),
    ]),
  );

  // Hold-clock distribution per timeframe (all clocks started in window).
  const nowMs = Date.now();
  const weekMs = 7 * 86_400_000;
  const monthMs = 30 * 86_400_000;
  const emptyBucket = () => ({ OK: 0, WARNING: 0, EXCEEDED: 0, total: 0 });
  const holdClockBuckets = {
    daily: emptyBucket(),
    weekly: emptyBucket(),
    monthly: emptyBucket(),
    tillDate: emptyBucket(),
  };
  for (const clock of clockComputation.clocks) {
    const startedMs = Date.parse(clock.startedAt);
    if (Number.isNaN(startedMs)) continue;
    const windows: Array<keyof typeof holdClockBuckets> = [];
    if (startedMs >= dayStart.getTime()) windows.push("daily", "weekly", "monthly", "tillDate");
    else if (startedMs >= nowMs - monthMs) windows.push("monthly", "tillDate");
    else if (startedMs >= nowMs - weekMs) windows.push("weekly", "tillDate");
    else windows.push("tillDate");
    for (const w of windows) {
      holdClockBuckets[w][clock.level] += 1;
      holdClockBuckets[w].total += 1;
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      batches: batchCount,
      trays: trayCount,
      traysInColdRooms: coldRoomTrayCount,
      movementsToday,
    },
    movementMixToday: movementMix.map((row) => ({
      type: row.type,
      count: row._count._all,
    })),
    hourlyMovements: hourlyMovements.map((row) => ({
      hour: row.hour.toISOString(),
      count: Number(row.count),
    })),
    rooms,
    stageHealth,
    holdClockBuckets,
    recentEvents: recentEvents.map((event) => ({
      id: event.id,
      type: event.type,
      remarks: event.remarks,
      at: event.at.toISOString(),
      by: event.actorUserId,
      actorName: event.actor.fullName,
      trayId: event.trayId,
      transition:
        event.fromSnapshot && event.toSnapshot
          ? `${event.fromSnapshot} → ${event.toSnapshot}`
          : event.toSnapshot ?? event.fromSnapshot ?? "",
      locationName: event.locationName ?? "",
      productName: event.binder.productName,
      lotNo: event.binder.lotNo,
      batchNo: event.binder.batchNo,
    })),
  };
}
