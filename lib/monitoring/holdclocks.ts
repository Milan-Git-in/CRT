import { Prisma, PrismaClient } from "@prisma/client";
import { computeTrayClocks, levelFor, type ComputedHoldClock, type HoldClockBinderInfo } from "../../src/domain/holdtime";
import type { Alert, HoldLevel, HoldRule, MovementEvent } from "../../src/domain/types";
import { getHoldRules, getWorkflowStages } from "../config/workflow";

type DbClient = PrismaClient | Prisma.TransactionClient;

const MAX_TRAY_ROWS = 20_000;
/**
 * Per-tray bound on trigger-matching movement events fed to the clock
 * engine. Only events matching an active rule's start/stop trigger affect
 * clock computation, so non-trigger events are filtered in SQL — this is
 * exact, not an approximation. The bound exists only as a memory safety
 * valve; trays exceeding it set `truncated`.
 */
const MAX_EVENTS_PER_TRAY = 500;

/** SQL fragment matching one hold-rule trigger against MovementEvent columns. */
function triggerCondition(trigger: string): Prisma.Sql {
  for (const prefix of ["STAGE_ENTER:", "STAGE_EXIT:"] as const) {
    if (trigger.startsWith(prefix)) {
      const kind = prefix === "STAGE_ENTER:" ? "STAGE_ENTER" : "STAGE_EXIT";
      return Prisma.sql`("type"::text = ${kind} AND "stageId" = ${trigger.slice(prefix.length)})`;
    }
  }
  return Prisma.sql`("type"::text = ${trigger})`;
}

/**
 * Active hold rules minus any rule that opens a clock on entering a
 * STORAGE-kind stage. Storage is where trays legitimately dwell, so
 * time-in-storage is never a hold-clock violation; rules measuring
 * time until storage or outside it are unaffected.
 */
async function effectiveHoldRules(db: DbClient): Promise<HoldRule[]> {
  const [rules, { stages }] = await Promise.all([getHoldRules(db), getWorkflowStages(db)]);
  const storageIds = new Set(stages.filter((s) => s.kind === "STORAGE").map((s) => s.id));
  return rules.filter((rule) => {
    if (!rule.active || rule.limitMinutes <= 0) return false;
    const m = /^STAGE_ENTER:(.+)$/.exec(rule.startTrigger);
    return !(m && storageIds.has(m[1]));
  });
}

export interface HoldClockComputation {
  clocks: ComputedHoldClock[];
  truncated: boolean;
}

/**
 * Hold-clock computation is the most expensive read in the app: it scans every
 * tray plus trigger-matching movement events (bounded per tray). MovementEvent
 * is append-only,
 * so (count, max(at)) is a cheap invalidation probe. Results are cached per
 * department scope and refreshed for open clocks on every read, so elapsed
 * time stays live while the heavy scan is amortized. The max-age bound keeps
 * rule/config changes and restores visible within a minute.
 */
const CLOCK_CACHE_MAX_STALE_MS = 60_000;

interface ClockCacheEntry {
  version: string;
  computedAtMs: number;
  nowMs: number;
  clocks: ComputedHoldClock[];
  truncated: boolean;
  pending?: Promise<HoldClockComputation>;
}

const clockCache = new Map<string, ClockCacheEntry>();

async function movementVersion(db: DbClient): Promise<string> {
  const rows = await db.$queryRaw<{ c: bigint; m: Date | null }[]>`
    SELECT COUNT(*)::bigint AS c, MAX("at") AS m FROM "MovementEvent"
  `;
  const row = rows[0];
  return `${row?.c ?? BigInt(0)}:${row?.m ? row.m.getTime() : 0}`;
}

function refreshOpenClocks(
  clocks: ComputedHoldClock[],
  computedNowMs: number,
  nowMs: number,
): ComputedHoldClock[] {
  if (nowMs <= computedNowMs) return clocks;
  const delta = nowMs - computedNowMs;
  return clocks.map((clock) => {
    if (!clock.open) return clock;
    const elapsedMs = clock.elapsedMs + delta;
    const percent = clock.limitMs > 0 ? (elapsedMs / clock.limitMs) * 100 : 0;
    return {
      ...clock,
      elapsedMs,
      percent,
      level: levelFor(elapsedMs, clock.limitMs, clock.warnAtPercent),
    };
  });
}

async function computeAllHoldClocksUncached(
  db: DbClient,
  options: { departmentId?: string; now?: Date },
): Promise<HoldClockComputation> {
  const nowMs = (options.now ?? new Date()).getTime();
  const [activeRules, trayRows] = await Promise.all([
    effectiveHoldRules(db),
    db.productTray.findMany({
      where: options.departmentId
        ? { binder: { departmentId: options.departmentId } }
        : undefined,
      select: {
        id: true,
        binderId: true,
        stageId: true,
        binder: {
          select: { productName: true, lotNo: true, batchNo: true, departmentId: true, holdLimitMinutes: true },
        },
      },
      orderBy: { id: "asc" },
      take: MAX_TRAY_ROWS + 1,
    }),
  ]);

  const truncated = trayRows.length > MAX_TRAY_ROWS;
  const trays = trayRows.slice(0, MAX_TRAY_ROWS);
  if (trays.length === 0 || activeRules.length === 0) {
    return { clocks: [], truncated };
  }

  const trayIds = trays.map((tray) => tray.id);

  // Only trigger-matching events can open/close a clock (see
  // computeTrayClocks), so filtering to them in SQL is lossless. A global
  // row cap biased to the oldest events would silently drop recent
  // movements; instead each tray gets its newest MAX_EVENTS_PER_TRAY
  // trigger events via a window function.
  const triggers = new Set<string>();
  for (const rule of activeRules) {
    triggers.add(rule.startTrigger);
    triggers.add(rule.stopTrigger);
  }
  const triggerSql = Prisma.join(
    Array.from(triggers, triggerCondition),
    " OR ",
  );

  type RawEventRow = {
    id: string;
    binderId: string;
    trayId: string | null;
    type: string;
    stageId: string | null;
    remarks: string;
    at: Date;
    actorUserId: string;
    durationMs: bigint | number | null;
    rn: bigint | number;
  };

  const eventRows = await db.$queryRaw<RawEventRow[]>`
    SELECT "id", "binderId", "trayId", "type", "stageId", "remarks", "at", "actorUserId", "durationMs", "rn"
    FROM (
      SELECT e.*,
        ROW_NUMBER() OVER (PARTITION BY e."trayId" ORDER BY e."at" DESC, e."id" DESC) AS "rn"
      FROM "MovementEvent" e
      WHERE e."trayId" = ANY(${trayIds})
        AND (${triggerSql})
    ) t
    WHERE t."rn" <= ${BigInt(MAX_EVENTS_PER_TRAY + 1)}
    ORDER BY t."at" ASC, t."id" ASC
  `;

  const eventsTruncated = eventRows.some((row) => Number(row.rn) > MAX_EVENTS_PER_TRAY);
  const boundedEvents = eventRows.filter((row) => Number(row.rn) <= MAX_EVENTS_PER_TRAY);

  const eventsByTray = new Map<string, MovementEvent[]>();
  for (const row of boundedEvents) {
    if (!row.trayId) continue;
    const event: MovementEvent = {
      id: row.id,
      binderId: row.binderId,
      trayId: row.trayId,
      type: row.type as MovementEvent["type"],
      ...(row.stageId ? { stageId: row.stageId } : {}),
      remarks: row.remarks,
      at: row.at.toISOString(),
      by: row.actorUserId,
      ...(row.durationMs !== null ? { durationMs: Number(row.durationMs) } : {}),
    };
    const list = eventsByTray.get(row.trayId);
    if (list) list.push(event);
    else eventsByTray.set(row.trayId, [event]);
  }

  const binderInfo = new Map<string, HoldClockBinderInfo>();
  const clocks: ComputedHoldClock[] = [];
  for (const tray of trays) {
    if (!binderInfo.has(tray.binderId)) {
      binderInfo.set(tray.binderId, {
        productName: tray.binder.productName,
        lotNo: tray.binder.lotNo,
        batchNo: tray.binder.batchNo,
        departmentId: tray.binder.departmentId,
        holdLimitMinutes: tray.binder.holdLimitMinutes,
      });
    }
    const trayEvents = eventsByTray.get(tray.id) ?? [];
    clocks.push(
      ...computeTrayClocks(
        tray,
        trayEvents,
        activeRules,
        binderInfo.get(tray.binderId),
        nowMs,
      ),
    );
  }

  return { clocks, truncated: truncated || eventsTruncated };
}

/**
 * Derive every hold clock (SPEC R3) from immutable movement events.
 * `departmentId` scopes results for HOD users (SPEC R7).
 *
 * Cached: the (count, max(at)) probe on MovementEvent invalidates on any new
 * event; open clocks are re-aged on every read so elapsed/level stay live.
 * Explicit `now` (tests) and transaction clients bypass the cache.
 */
export async function computeAllHoldClocks(
  db: DbClient,
  options: { departmentId?: string; now?: Date } = {},
): Promise<HoldClockComputation> {
  const nowMs = (options.now ?? new Date()).getTime();
  if (options.now || !(db instanceof PrismaClient)) {
    return computeAllHoldClocksUncached(db, options);
  }

  const cacheKey = options.departmentId ?? "";
  const version = await movementVersion(db);
  const entry = clockCache.get(cacheKey);

  // Single-flight: concurrent misses share one computation.
  if (entry?.pending) {
    const result = await entry.pending;
    return {
      clocks: refreshOpenClocks(result.clocks, entry.nowMs, nowMs),
      truncated: result.truncated,
    };
  }

  const age = entry ? nowMs - entry.computedAtMs : Infinity;
  if (entry && entry.version === version && age < CLOCK_CACHE_MAX_STALE_MS) {
    return {
      clocks: refreshOpenClocks(entry.clocks, entry.nowMs, nowMs),
      truncated: entry.truncated,
    };
  }

  const placeholder: ClockCacheEntry = {
    version,
    computedAtMs: nowMs,
    nowMs,
    clocks: [],
    truncated: false,
  };
  clockCache.set(cacheKey, placeholder);
  placeholder.pending = computeAllHoldClocksUncached(db, options)
    .then((result) => {
      clockCache.set(cacheKey, {
        version,
        computedAtMs: Date.now(),
        nowMs,
        clocks: result.clocks,
        truncated: result.truncated,
      });
      return result;
    })
    .catch((error) => {
      if (clockCache.get(cacheKey) === placeholder) clockCache.delete(cacheKey);
      throw error;
    });

  return placeholder.pending;
}

function alertLevelReachedAt(clock: ComputedHoldClock): number {
  const thresholdMs =
    clock.level === "EXCEEDED"
      ? clock.limitMs
      : (clock.limitMs * clock.warnAtPercent) / 100;
  return Date.parse(clock.startedAt) + thresholdMs;
}

/**
 * Derive the alert list (SPEC R3): one alert per WARNING/EXCEEDED level per
 * clock, joined with persisted acknowledgements.
 */
export async function getAlerts(
  db: DbClient,
  options: { departmentId?: string } = {},
): Promise<{ alerts: Alert[]; truncated: boolean }> {
  const { clocks, truncated } = await computeAllHoldClocks(db, options);
  const alertClocks = clocks.filter(
    (clock) => clock.level === "WARNING" || clock.level === "EXCEEDED",
  );
  if (alertClocks.length === 0) {
    return { alerts: [], truncated };
  }

  const acks = await db.alertAck.findMany({
    where: { clockKey: { in: alertClocks.map((clock) => clock.clockKey) } },
  });
  const ackByKey = new Map(acks.map((ack) => [ack.clockKey, ack]));

  const alerts: Alert[] = alertClocks.map((clock) => {
    const ack = ackByKey.get(clock.clockKey);
    return {
      id: clock.clockKey,
      binderId: clock.binderId,
      trayId: clock.trayId,
      ruleId: clock.ruleId,
      level: clock.level as HoldLevel,
      raisedAt: new Date(alertLevelReachedAt(clock)).toISOString(),
      startedAt: clock.startedAt,
      ...(clock.stoppedAt ? { stoppedAt: clock.stoppedAt } : {}),
      elapsedMs: clock.elapsedMs,
      limitMs: clock.limitMs,
      percent: clock.percent,
      ruleName: clock.ruleName,
      ...(ack
        ? {
            ackBy: ack.ackBy,
            ackAt: ack.ackAt.toISOString(),
            ackRemarks: ack.ackRemarks,
          }
        : {}),
    };
  });

  alerts.sort((a, b) => {
    const severity = (level: HoldLevel) => (level === "EXCEEDED" ? 0 : 1);
    const diff = severity(a.level) - severity(b.level);
    return diff !== 0 ? diff : Date.parse(b.raisedAt) - Date.parse(a.raisedAt);
  });

  return { alerts, truncated };
}

/** Parse a clock key produced by `clockKeyFor` (trayId|ruleId|startedAtMs). */
export function parseClockKey(
  clockKey: string,
): { trayId: string; ruleId: string; startedAtMs: number } | null {
  const separator = clockKey.lastIndexOf("|");
  if (separator <= 0) return null;
  const trayId = clockKey.slice(0, separator);
  const rest = clockKey.slice(separator + 1);
  const second = rest.lastIndexOf("|");
  if (second <= 0) return null;
  const ruleId = rest.slice(0, second);
  const startedAtMs = Number(rest.slice(second + 1));
  if (!trayId || !ruleId || !Number.isFinite(startedAtMs)) return null;
  return { trayId, ruleId, startedAtMs };
}

/** Recompute clocks for a single tray — cheap enough for ack validation. */
export async function findClockForTray(
  db: DbClient,
  trayId: string,
  ruleId: string,
  startedAtMs: number,
  now = new Date(),
): Promise<ComputedHoldClock | null> {
  const [tray, rules, eventRows] = await Promise.all([
    db.productTray.findUnique({
      where: { id: trayId },
      select: {
        id: true,
        binderId: true,
        stageId: true,
        binder: {
          select: { productName: true, lotNo: true, batchNo: true, departmentId: true, holdLimitMinutes: true },
        },
      },
    }),
    effectiveHoldRules(db),
    db.movementEvent.findMany({
      where: { trayId },
      // Newest-first: if a tray ever exceeds the cap, recent movements
      // (which decide open clocks) are kept rather than ancient history.
      // computeTrayClocks re-sorts ascending internally.
      orderBy: [{ at: "desc" }, { id: "desc" }],
      take: 50_000,
      select: {
        id: true,
        binderId: true,
        trayId: true,
        type: true,
        stageId: true,
        remarks: true,
        at: true,
        actorUserId: true,
        durationMs: true,
      },
    }),
  ]);
  if (!tray) return null;

  const events: MovementEvent[] = eventRows.map((row) => ({
    id: row.id,
    binderId: row.binderId,
    ...(row.trayId ? { trayId: row.trayId } : {}),
    type: row.type,
    ...(row.stageId ? { stageId: row.stageId } : {}),
    remarks: row.remarks,
    at: row.at.toISOString(),
    by: row.actorUserId,
    ...(row.durationMs !== null ? { durationMs: Number(row.durationMs) } : {}),
  }));

  const binder: HoldClockBinderInfo = {
    productName: tray.binder.productName,
    lotNo: tray.binder.lotNo,
    batchNo: tray.binder.batchNo,
    departmentId: tray.binder.departmentId,
    holdLimitMinutes: tray.binder.holdLimitMinutes,
  };
  const clocks = computeTrayClocks(
    tray,
    events,
    rules,
    binder,
    now.getTime(),
  );
  return clocks.find((clock) => clock.clockKey === `${trayId}|${ruleId}|${startedAtMs}`) ?? null;
}
