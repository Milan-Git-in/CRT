import type { MovementEvent, ProductTray, WorkflowStage } from "./types";

export interface StageInspectionSummary {
  stageId: string;
  stageName: string;
  trayCount: number;
  inspectedTrayCount: number;
  totalVials: number;
  inspectedVials: number;
  uninspectedVials: number;
  missingQuantityCount: number;
  missingInspectedQuantityCount: number;
  missingUninspectedQuantityCount: number;
}

export function summarizeInspectedVials(
  trays: ProductTray[],
  stages: WorkflowStage[],
): StageInspectionSummary[] {
  const stageOrder = new Map(stages.map((stage, index) => [stage.id, index]));
  const summaries = new Map<string, StageInspectionSummary>();

  for (const tray of trays) {
    let summary = summaries.get(tray.stageId);
    if (!summary) {
      summary = {
        stageId: tray.stageId,
        stageName: stages.find((stage) => stage.id === tray.stageId)?.name || tray.stageId,
        trayCount: 0,
        inspectedTrayCount: 0,
        totalVials: 0,
        inspectedVials: 0,
        uninspectedVials: 0,
        missingQuantityCount: 0,
        missingInspectedQuantityCount: 0,
        missingUninspectedQuantityCount: 0,
      };
      summaries.set(tray.stageId, summary);
    }

    summary.trayCount += 1;
    const inspected = tray.inspectionStatus === "INSPECTED";
    if (inspected) summary.inspectedTrayCount += 1;

    if (tray.quantity === undefined || !Number.isFinite(tray.quantity) || tray.quantity < 0) {
      summary.missingQuantityCount += 1;
      if (inspected) summary.missingInspectedQuantityCount += 1;
      else summary.missingUninspectedQuantityCount += 1;
      continue;
    }

    summary.totalVials += tray.quantity;
    if (inspected) summary.inspectedVials += tray.quantity;
    else summary.uninspectedVials += tray.quantity;
  }

  return Array.from(summaries.values()).sort((a, b) =>
    (stageOrder.get(a.stageId) ?? Number.MAX_SAFE_INTEGER) -
      (stageOrder.get(b.stageId) ?? Number.MAX_SAFE_INTEGER) ||
    a.stageName.localeCompare(b.stageName)
  );
}

export interface ColdRoomExcursionRow {
  trayId: string;
  trayNumber?: number;
  /** Location the tray was unloaded from (cold room id + display name). */
  coldRoomOutId?: string;
  coldRoomOutName?: string;
  unloadedAt: string;
  unloadedBy: string;
  vialsOutside?: number;
  /** Last corridor-stage exit inside the excursion window (VR-17 column E). */
  corridorExitedAt?: string;
  corridorExitedBy?: string;
  /** Inspected vials once inspection completed = inspected returned + taken for dilution. */
  inspectedVialsAfterInspection?: number;
  /** Location the tray was loaded back into (cold room id + display name). */
  coldRoomInId?: string;
  coldRoomInName?: string;
  returnedAt?: string;
  returnedBy?: string;
  dilutionVialCount?: number;
  inspectedVialsReturned?: number;
  uninspectedVialsReturned?: number;
  durationMs: number;
  open: boolean;
  remarks: string;
}

export interface ColdRoomExcursionOptions {
  /** Stage ids whose kind is CORRIDOR; used to fill the corridor-unload column. */
  corridorStageIds?: readonly string[];
}

export interface ColdRoomExcursionSummary {
  rows: ColdRoomExcursionRow[];
  totalDurationMs: number | null;
  hasRecords: boolean;
  historyIncomplete: boolean;
}

/**
 * Pairs each tray's UNLOAD boundary event with the next LOAD event to rebuild
 * the paper "Inspection Record" movement table. Open excursions run through
 * `now`. Orphaned boundary events mark the history incomplete rather than
 * being silently dropped.
 */
export function summarizeColdRoomExcursions(
  events: MovementEvent[],
  trays: ReadonlyArray<Pick<ProductTray, "id" | "trayNumber">>,
  now: number,
  options: ColdRoomExcursionOptions = {},
): ColdRoomExcursionSummary {
  const trayNumberById = new Map(trays.map((tray) => [tray.id, tray.trayNumber]));
  const corridorStageIds = new Set(options.corridorStageIds ?? []);
  const byTray = new Map<string, MovementEvent[]>();
  const corridorExitsByTray = new Map<string, MovementEvent[]>();
  for (const event of events) {
    if (!event.trayId) continue;
    if (event.type === "STAGE_EXIT" && event.stageId && corridorStageIds.has(event.stageId)) {
      const list = corridorExitsByTray.get(event.trayId) ?? [];
      list.push(event);
      corridorExitsByTray.set(event.trayId, list);
      continue;
    }
    if (event.type !== "UNLOAD" && event.type !== "LOAD") continue;
    const list = byTray.get(event.trayId) ?? [];
    list.push(event);
    byTray.set(event.trayId, list);
  }
  for (const list of corridorExitsByTray.values()) {
    list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  /** Latest corridor-stage exit strictly inside (unloadedAt, boundaryAt). */
  const corridorExitWithin = (trayId: string, afterMs: number, beforeMs: number) => {
    const exits = corridorExitsByTray.get(trayId);
    if (!exits) return undefined;
    let found: MovementEvent | undefined;
    for (const exit of exits) {
      const t = Date.parse(exit.at);
      if (Number.isFinite(t) && t > afterMs && t < beforeMs) found = exit;
      if (Number.isFinite(t) && t >= beforeMs) break;
    }
    return found;
  };

  const rows: ColdRoomExcursionRow[] = [];
  let hasRecords = false;
  let historyIncomplete = false;
  let totalDurationMs = 0;
  let hasKnownDuration = false;

  byTray.forEach((trayEvents, trayId) => {
    const ordered = [...trayEvents].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    let pending: MovementEvent | undefined;
    for (const event of ordered) {
      hasRecords = true;
      const eventTime = Date.parse(event.at);
      if (!Number.isFinite(eventTime)) {
        historyIncomplete = true;
        continue;
      }
      if (event.type === "UNLOAD") {
        if (pending) historyIncomplete = true;
        pending = event;
        continue;
      }
      if (!pending) {
        // A LOAD with no preceding UNLOAD is the tray's first entry into the
        // cold room, not an excursion return — nothing to pair or flag.
        continue;
      }
      const unloadTime = Date.parse(pending.at);
      const durationMs = Math.max(0, eventTime - unloadTime);
      totalDurationMs += durationMs;
      hasKnownDuration = true;
      const corridorExit = corridorExitWithin(trayId, unloadTime, eventTime);
      rows.push({
        trayId,
        ...(trayNumberById.has(trayId) ? { trayNumber: trayNumberById.get(trayId) } : {}),
        ...(pending.locationId ? { coldRoomOutId: pending.locationId } : {}),
        ...(pending.locationName ? { coldRoomOutName: pending.locationName } : {}),
        unloadedAt: pending.at,
        unloadedBy: pending.by,
        ...(pending.quantitySnapshot !== undefined ? { vialsOutside: pending.quantitySnapshot } : {}),
        ...(corridorExit
          ? { corridorExitedAt: corridorExit.at, corridorExitedBy: corridorExit.by }
          : {}),
        ...(event.inspectedVialCountSnapshot !== undefined
          ? {
              inspectedVialsAfterInspection:
                event.inspectedVialCountSnapshot + (event.dilutionVialCount ?? 0),
            }
          : {}),
        ...(event.locationId ? { coldRoomInId: event.locationId } : {}),
        ...(event.locationName ? { coldRoomInName: event.locationName } : {}),
        returnedAt: event.at,
        returnedBy: event.by,
        ...(event.dilutionVialCount !== undefined ? { dilutionVialCount: event.dilutionVialCount } : {}),
        ...(event.inspectedVialCountSnapshot !== undefined
          ? { inspectedVialsReturned: event.inspectedVialCountSnapshot }
          : {}),
        ...(event.uninspectedVialCountSnapshot !== undefined
          ? { uninspectedVialsReturned: event.uninspectedVialCountSnapshot }
          : {}),
        durationMs,
        open: false,
        remarks: event.remarks || pending.remarks,
      });
      pending = undefined;
    }
    if (pending) {
      const unloadTime = Date.parse(pending.at);
      const durationMs = Number.isFinite(now) && now >= unloadTime ? now - unloadTime : 0;
      if (Number.isFinite(now) && now >= unloadTime) {
        totalDurationMs += durationMs;
        hasKnownDuration = true;
      } else {
        historyIncomplete = true;
      }
      const corridorExit = Number.isFinite(now)
        ? corridorExitWithin(trayId, unloadTime, now)
        : undefined;
      rows.push({
        trayId,
        ...(trayNumberById.has(trayId) ? { trayNumber: trayNumberById.get(trayId) } : {}),
        ...(pending.locationId ? { coldRoomOutId: pending.locationId } : {}),
        ...(pending.locationName ? { coldRoomOutName: pending.locationName } : {}),
        unloadedAt: pending.at,
        unloadedBy: pending.by,
        ...(pending.quantitySnapshot !== undefined ? { vialsOutside: pending.quantitySnapshot } : {}),
        ...(corridorExit
          ? { corridorExitedAt: corridorExit.at, corridorExitedBy: corridorExit.by }
          : {}),
        durationMs,
        open: true,
        remarks: pending.remarks,
      });
    }
  });

  rows.sort((a, b) => Date.parse(a.unloadedAt) - Date.parse(b.unloadedAt));
  return {
    rows,
    totalDurationMs: hasKnownDuration ? totalDurationMs : null,
    hasRecords,
    historyIncomplete,
  };
}
