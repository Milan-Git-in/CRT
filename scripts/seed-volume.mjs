// Dev-only HIGH-VOLUME seeder for capacity/load testing.
// Creates realistic binders/trays/movement history at scale so k6 numbers
// mean something. Run against the cold-room-tracker dev DB only.
//
//   node scripts/seed-volume.mjs                 # default ~1500 binders
//   BINDERS=3000 TRAYS=8 node scripts/seed-volume.mjs
//   PURGE=1 node scripts/seed-volume.mjs         # delete volume rows first
//
// Idempotent-ish: refuses to run twice unless PURGE=1.

import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";

const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
const raw = env.split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
const url = raw.slice("DATABASE_URL=".length).trim().replace("@db:5432/", "@127.0.0.1:5433/");
const prisma = new PrismaClient({ datasources: { db: { url } } });

const BINDER_COUNT = Number(process.env.BINDERS ?? 1500);
const TRAYS_PER_BINDER = Number(process.env.TRAYS ?? 7);
const SPAN_DAYS = Number(process.env.SPAN_DAYS ?? 90);
const CHUNK = 2000;
const ID_PREFIX = "vol-";

const HOUR = 3600_000, MIN = 60_000;
const now = Date.now();
const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261228);
const ri = (min, max) => Math.floor(rand() * (max - min + 1)) + min;
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const chance = (p) => rand() < p;

// --- reference data ----------------------------------------------------------
const stages = await prisma.workflowStage.findMany({ orderBy: { order: "asc" } });
const stageById = new Map(stages.map((s) => [s.id, s]));
const crLocations = await prisma.location.findMany({ where: { code: { startsWith: "CR-" } } });
const areas = await prisma.location.findMany({ where: { type: "AREA" } });
const vr = areas[0];
const racks = await prisma.rack.findMany({ where: { active: true } });
const departments = (await prisma.department.findMany()).filter((d) => !/cold/i.test(d.name));
const users = await prisma.appUser.findMany({
  where: { userId: { in: ["init1", "init2", "hod1", "qa1", "admin1", "multi1", "newuser1"] } },
});
if (!crLocations.length || !vr || !racks.length || !departments.length || !users.length) {
  throw new Error("Baseline masters missing — run scripts/seed-demo-baseline.mjs first.");
}

const STAGE_RECEIVED = "filling-complete";
const STAGE_COLD = "cold-room";
const STAGE_CORRIDOR = "corridor";
const STAGE_VI = "visual-inspection";
const STAGE_PACKING = "packing";
const STAGE_PACKED = "packed";

const PRODUCTS = [
  { name: "Ceftriaxone", strength: "1g", code: "CTX" },
  { name: "Paracetamol", strength: "500mg", code: "PCM" },
  { name: "Insulin Glargine", strength: "100IU/ml", code: "INS" },
  { name: "Omeprazole", strength: "20mg", code: "OME" },
  { name: "Dexamethasone", strength: "4mg", code: "DEX" },
  { name: "TestMab", strength: "100mg", code: "TMB" },
];

const actor = () => pick(users).userId;
const stageName = (id) => stageById.get(id)?.name ?? id;

function inspectionFor(quantity, progress) {
  if (progress >= 3) return { inspected: quantity, uninspected: 0 };
  if (progress === 2) {
    const inspected = Math.floor(quantity * (0.6 + rand() * 0.4));
    return { inspected, uninspected: quantity - inspected };
  }
  if (progress === 1 && chance(0.3)) {
    const inspected = Math.min(ri(60, 95), quantity);
    return { inspected, uninspected: quantity - inspected };
  }
  return { inspected: 0, uninspected: quantity };
}
const statusOf = (i, u) => (i === 0 ? "UNINSPECTED" : u === 0 ? "INSPECTED" : "PARTIALLY_INSPECTED");

// --- purge option --------------------------------------------------------------
if (process.env.PURGE === "1") {
  console.log("Purging volume-seeded rows...");
  const binders = await prisma.binder.findMany({
    where: { id: { startsWith: ID_PREFIX } },
    select: { id: true },
  });
  const ids = binders.map((b) => b.id);
  if (ids.length) {
    // excursions reference events; events/trays reference binders — delete in FK order
    const trays = await prisma.productTray.findMany({ where: { binderId: { in: ids } }, select: { id: true } });
    const trayIds = trays.map((t) => t.id);
    const events = await prisma.movementEvent.findMany({ where: { binderId: { in: ids } }, select: { id: true } });
    const eventIds = events.map((e) => e.id);
    await prisma.coldRoomExcursion.deleteMany({ where: { startEventId: { in: eventIds } } });
    await prisma.movementEvent.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.productTray.deleteMany({ where: { id: { in: trayIds } } });
    await prisma.binder.deleteMany({ where: { id: { in: ids } } });
    console.log(`Deleted ${ids.length} binders and dependents.`);
  } else {
    console.log("Nothing to purge.");
  }
  await prisma.$disconnect();
  process.exit(0);
}

const existing = await prisma.binder.count({ where: { id: { startsWith: ID_PREFIX } } });
if (existing > 0) {
  console.log(`Volume binders already exist (${existing}). Run with PURGE=1 to reseed.`);
  process.exit(0);
}

// --- generate ------------------------------------------------------------------
console.log(`Generating ${BINDER_COUNT} binders x ${TRAYS_PER_BINDER} trays over ${SPAN_DAYS} days...`);

const allBinders = [];
const allTrays = [];
const allEvents = [];
const allExcursions = [];

for (let i = 0; i < BINDER_COUNT; i++) {
  const product = PRODUCTS[i % PRODUCTS.length];
  const seq = String(100000 + i);
  const lotNo = `VLOT-${product.code}-${seq}`;
  const batchNo = `VBAT-2026-${seq}`;
  // ~40% of batches received in the last 24h so "today" metrics stay dense
  const receivedAt = chance(0.4)
    ? now - ri(1, 20) * HOUR
    : now - ri(1, SPAN_DAYS) * 24 * HOUR - ri(0, 12) * HOUR;
  const binderId = `${ID_PREFIX}bnd-${String(i + 1).padStart(5, "0")}`;
  const trayCount = TRAYS_PER_BINDER;
  const dept = pick(departments);

  const binder = {
    id: binderId,
    productName: product.name,
    strength: product.strength,
    productCode: product.code,
    lotNo,
    lotNoCanonical: lotNo.toLowerCase(),
    batchNo,
    batchNoCanonical: batchNo.toLowerCase(),
    batchSize: String(pick([300, 500, 800, 1000, 1500])),
    trayCount,
    holdLimitMinutes: chance(0.25) ? pick([120, 240, 480]) : null,
    departmentId: dept.id,
    receivedFromFillingAt: new Date(receivedAt),
    stageId: STAGE_RECEIVED,
    locationId: vr.id,
    createdBy: pick(users).userId,
    createdAt: new Date(receivedAt),
  };
  allBinders.push(binder);

  allEvents.push({
    id: randomUUID(), binderId, trayId: null,
    type: "RECEIVED", stageId: STAGE_RECEIVED,
    locationId: vr.id, locationName: vr.name,
    remarks: "Batch received from filling suite",
    at: new Date(receivedAt),
    actorUserId: binder.createdBy, toSnapshot: stageName(STAGE_RECEIVED),
  });

  // distribute tray progress: 0..5
  const progressPlan = [];
  for (let j = 0; j < trayCount; j++) {
    const r = rand();
    progressPlan.push(r < 0.15 ? 0 : r < 0.40 ? 1 : r < 0.65 ? 2 : r < 0.82 ? 3 : r < 0.93 ? 4 : 5);
  }

  let binderFinalStage = STAGE_RECEIVED;
  let binderFinalLoc = vr;

  for (let j = 0; j < trayCount; j++) {
    const trayId = `${binderId}-tray-${String(j + 1).padStart(4, "0")}`;
    const quantity = pick([50, 100, 100, 100, 200]);
    const progress = progressPlan[j];
    const insp = inspectionFor(quantity, progress);

    // --- build journey events for this tray ---
    const events = [];
    const excursions = [];
    let t = receivedAt + ri(2, 30) * MIN;
    let stage = STAGE_RECEIVED;
    let loc = vr;
    let outsideSince = null;
    let legStart = t;

    const push = (type, at, extra = {}) => {
      events.push({
        id: randomUUID(),
        binderId,
        trayId,
        type,
        at: new Date(at),
        actorUserId: actor(),
        remarks: extra.remarks ?? "",
        stageId: extra.stageId ?? stage,
        locationId: extra.locationId ?? loc?.id ?? null,
        locationName: extra.locationName ?? (loc ? loc.name : null),
        rackId: extra.rackId ?? null,
        quantitySnapshot: extra.snap ? quantity : null,
        inspectedVialCountSnapshot: extra.snap ? insp.inspected : null,
        uninspectedVialCountSnapshot: extra.snap ? insp.uninspected : null,
        inspectionStatusSnapshot: extra.snap ? statusOf(insp.inspected, insp.uninspected) : null,
        dilutionVialCount: extra.dilution ?? null,
        durationMs: extra.durationMs != null ? BigInt(extra.durationMs) : null,
        fromSnapshot: extra.from ?? null,
        toSnapshot: extra.to ?? null,
      });
      return events[events.length - 1];
    };

    const transition = (toStage, toLoc, gapMin) => {
      const at = t + gapMin * MIN;
      const fromName = stageName(stage);
      const toName = stageName(toStage);
      const enteringCold = toStage === STAGE_COLD;
      const leavingCold = stage === STAGE_COLD;

      push("STAGE_EXIT", at, {
        stageId: stage, remarks: "", durationMs: Math.max(0, at - legStart),
        from: fromName, to: toName,
      });
      push("STAGE_ENTER", at, {
        stageId: toStage, remarks: "", from: fromName, to: toName,
      });
      if (enteringCold) {
        const rack = chance(0.8) ? pick(racks) : null;
        const load = push("LOAD", at, {
          stageId: toStage, locationId: toLoc.id, locationName: toLoc.name, rackId: rack?.id ?? null,
          remarks: "Load tray into cold room storage", snap: true, from: loc ? loc.name : null, to: toLoc.name,
        });
        if (outsideSince) {
          excursions.push({
            id: randomUUID(), trayId,
            startEventId: outsideSince.id, endEventId: load.id,
            startedAt: outsideSince.at, endedAt: load.at,
          });
          outsideSince = null;
        }
        loc = toLoc;
      } else if (leavingCold) {
        const unload = push("UNLOAD", at + 3000, {
          stageId: stage, locationId: loc.id, locationName: loc.name,
          remarks: "Take tray out for inspection", snap: true,
          from: loc.name, to: toLoc.name,
        });
        outsideSince = unload;
        loc = toLoc;
      } else {
        loc = toLoc;
      }
      stage = toStage;
      t = at;
      legStart = at;
    };

    push("STAGE_ENTER", t, {
      stageId: STAGE_RECEIVED, remarks: "Tray-level tracking started when tray labels were issued",
      from: null, to: stageName(STAGE_RECEIVED),
    });
    legStart = t;

    const cr = pick(crLocations);
    const path = [];
    if (progress > 0) {
      path.push([STAGE_COLD, cr, ri(30, 240)]);
      path.push([STAGE_COLD, cr, ri(60, 600)]);
      if (progress >= 2) {
        const outsideLegs = progress >= 3
          ? [[STAGE_CORRIDOR, vr, ri(15, 60)], [STAGE_VI, vr, ri(45, 300)], [STAGE_CORRIDOR, vr, ri(10, 40)]]
          : chance(0.4)
            ? [[STAGE_CORRIDOR, vr, ri(20, 120)]]
            : [[STAGE_CORRIDOR, vr, ri(20, 120)], [STAGE_VI, vr, ri(60, 400)]];
        for (const leg of outsideLegs) path.push(leg);
        if (progress === 2) {
          // stays outside — open excursion
        } else {
          path.push([STAGE_COLD, cr, ri(30, 120)]);
          if (progress >= 3) path.push([STAGE_PACKING, vr, ri(60, 300)]);
          if (progress >= 4) path.push([STAGE_PACKED, vr, ri(30, 240)]);
        }
      }
    }

    const totalGap = path.reduce((s, [, , g]) => s + g, 0);
    const avail = now - 5 * MIN - t;
    const scale = totalGap > 0 && avail < totalGap * MIN ? Math.max(avail / (totalGap * MIN), 0.02) : 1;
    for (const [toStage, toLoc, gap] of path) {
      transition(toStage, toLoc, Math.max(1, Math.round(gap * scale)));
    }

    if (outsideSince) {
      excursions.push({
        id: randomUUID(), trayId,
        startEventId: outsideSince.id, endEventId: null,
        startedAt: outsideSince.at, endedAt: null,
      });
    }

    const tray = {
      id: trayId, binderId, trayNumber: j + 1,
      quantity: String(quantity),
      creationDate: new Date(receivedAt + ri(1, 30) * MIN),
      expirationDate: new Date(receivedAt + 540 * 24 * HOUR),
      inspectedVialCount: insp.inspected,
      uninspectedVialCount: insp.uninspected,
      inspectionStatus: statusOf(insp.inspected, insp.uninspected),
      stageId: stage,
      locationId: loc?.id ?? null,
      rackId: loc?.type === "COLD_ROOM" ? pick(racks).id : null,
      updatedAt: new Date(now - ri(0, 300) * MIN),
    };
    allTrays.push(tray);
    allEvents.push(...events);
    allExcursions.push(...excursions);

    // binder tracks the "most advanced" tray
    const order = [STAGE_PACKED, STAGE_PACKING, STAGE_VI, STAGE_CORRIDOR, STAGE_COLD, STAGE_RECEIVED];
    if (order.indexOf(stage) < order.indexOf(binderFinalStage)) {
      binderFinalStage = stage;
      binderFinalLoc = loc ?? vr;
    }
  }

  binder.stageId = binderFinalStage;
  binder.locationId = binderFinalStage === STAGE_COLD ? crLocations[0].id : binderFinalLoc?.id ?? vr.id;
  binder.coldRoomId = binderFinalStage === STAGE_COLD ? crLocations[0].id : null;
  binder.rackId = binderFinalStage === STAGE_COLD ? racks[0]?.id ?? null : null;
}

// --- insert ----------------------------------------------------------------------
console.log(`Inserting ${allBinders.length} binders, ${allTrays.length} trays, ${allEvents.length} events, ${allExcursions.length} excursions...`);

for (let i = 0; i < allBinders.length; i += CHUNK) {
  await prisma.binder.createMany({ data: allBinders.slice(i, i + CHUNK) });
}
console.log("  binders done");
for (let i = 0; i < allTrays.length; i += CHUNK) {
  await prisma.productTray.createMany({ data: allTrays.slice(i, i + CHUNK) });
}
console.log("  trays done");
for (let i = 0; i < allEvents.length; i += CHUNK) {
  await prisma.movementEvent.createMany({ data: allEvents.slice(i, i + CHUNK) });
}
console.log("  events done");
for (let i = 0; i < allExcursions.length; i += CHUNK) {
  await prisma.coldRoomExcursion.createMany({ data: allExcursions.slice(i, i + CHUNK) });
}
console.log("  excursions done");

const [b, t, e, x] = await Promise.all([
  prisma.binder.count({ where: { id: { startsWith: ID_PREFIX } } }),
  prisma.productTray.count({ where: { id: { startsWith: ID_PREFIX } } }),
  prisma.movementEvent.count({ where: { binderId: { startsWith: ID_PREFIX } } }),
  prisma.coldRoomExcursion.count(),
]);
console.log(`Done. vol binders=${b} trays=${t} events=${e} excursions(total)=${x}`);
await prisma.$disconnect();
