// Dev-only baseline seeder: persists the §6 seed configuration and masters
// (locations, equipment, racks, rack rows, pallets, workflow stages, hold
// rules, sign route, barcode formats) into the database so the app has
// working FK targets and scannable barcodes.
// Run: node scripts/seed-demo-baseline.mjs
// Idempotent: upserts everything; safe to re-run.

import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
const raw = env.split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
const url = raw.slice("DATABASE_URL=".length).trim().replace("@db:5432/", "@127.0.0.1:5433/");
const prisma = new PrismaClient({ datasources: { db: { url } } });

const alloc = (entityType, entityId, barcode) => ({
  entityType,
  entityId,
  barcode,
  canonicalBarcode: barcode.trim().toLowerCase(),
});

const LOCATIONS = [
  { id: "cr-01", code: "CR-01", name: "Cold Room Chamber 01 (+2°C to +8°C)", type: "COLD_ROOM", departmentId: "dept-packing", peakCrateCount: 0 },
  { id: "cr-02", code: "CR-02", name: "Cold Room Chamber 02 (+2°C to +8°C)", type: "COLD_ROOM", departmentId: "dept-packing", peakCrateCount: 0 },
  { id: "area-filling", code: "AREA-FILL", name: "Sterile Filling Line A", type: "AREA", departmentId: "dept-packing" },
  { id: "area-vi", code: "AREA-VI", name: "Visual Inspection Cleanroom Area", type: "AREA", departmentId: "dept-vi" },
  { id: "area-packing", code: "AREA-PKG", name: "Primary & Secondary Packing Line 2", type: "AREA", departmentId: "dept-packing" },
];

const EQUIPMENT = [
  { id: "eq-filling-a", code: "FILL-A-01", name: "Sterile Filling Line A", locationId: "area-filling" },
  { id: "eq-cr01-ch01", code: "CR-01-CH-01", name: "Cold Room Chamber 01", locationId: "cr-01" },
  { id: "eq-cr02-ch01", code: "CR-02-CH-01", name: "Cold Room Chamber 02", locationId: "cr-02" },
  { id: "eq-vi-04a", code: "VI-04A", name: "Visual Inspection Station 04-A", locationId: "area-vi" },
  { id: "eq-pkg-02", code: "PKG-LINE-02", name: "Primary & Secondary Packing Line 2", locationId: "area-packing" },
];

const RACKS = [];
for (const room of ["cr-01", "cr-02"]) {
  const tag = room === "cr-01" ? "CR01" : "CR02";
  for (let i = 1; i <= 3; i++) {
    RACKS.push({ id: `rk-${tag.toLowerCase()}-${String(i).padStart(3, "0")}`, code: `RK-${tag}-${String(i).padStart(3, "0")}`, coldRoomId: room });
  }
}

const PALLETS = [];
for (let i = 1; i <= 12; i++) {
  const num = 100 + i;
  const rack = RACKS[(i - 1) % RACKS.length];
  PALLETS.push({
    id: `pl-${num}`,
    code: `PL-26-${String(num).padStart(6, "0")}`,
    rackId: rack.id,
    rowId: `${rack.id}-row-${((i - 1) % 3) + 1}`,
  });
}

const STAGES = [
  { id: "filling-complete", name: "Filling complete", kind: "START", order: 1, remarksRequired: false, nextStageIds: ["cold-room"], allowedRoles: ["INITIATOR"] },
  { id: "cold-room", name: "Cold room storage", kind: "STORAGE", order: 2, remarksRequired: true, nextStageIds: ["visual-inspection", "cold-room", "filling-complete"], allowedRoles: ["INITIATOR"] },
  { id: "visual-inspection", name: "Visual inspection", kind: "PROCESS", order: 3, remarksRequired: true, nextStageIds: ["packing", "cold-room"], allowedRoles: ["INITIATOR"] },
  { id: "packing", name: "Packing", kind: "PROCESS", order: 4, remarksRequired: true, nextStageIds: ["packed", "visual-inspection", "cold-room"], allowedRoles: ["INITIATOR"] },
  { id: "packed", name: "Packed", kind: "END", order: 5, remarksRequired: false, nextStageIds: ["packing", "cold-room"], allowedRoles: ["INITIATOR", "HOD", "QA"] },
  { id: "corridor", name: "Corridor (outside cold room)", kind: "CORRIDOR", order: 6, remarksRequired: true, nextStageIds: [], allowedRoles: ["INITIATOR"] },
];
const STAGE_VERSION = 2;

const HOLD_RULES = [
  { id: "rule-filling", name: "Filling complete hold time", startTrigger: "STAGE_ENTER:filling-complete", stopTrigger: "STAGE_EXIT:filling-complete", startStageId: "filling-complete", stopStageId: "filling-complete", limitMinutes: 60, warnAtPercent: 80 },
  { id: "rule-coldroom", name: "Cold room storage hold time", startTrigger: "STAGE_ENTER:cold-room", stopTrigger: "STAGE_EXIT:cold-room", startStageId: "cold-room", stopStageId: "cold-room", limitMinutes: 60, warnAtPercent: 80 },
  { id: "rule-inspection", name: "Visual inspection hold time", startTrigger: "STAGE_ENTER:visual-inspection", stopTrigger: "STAGE_EXIT:visual-inspection", startStageId: "visual-inspection", stopStageId: "visual-inspection", limitMinutes: 60, warnAtPercent: 80 },
  { id: "rule-packing", name: "Packing stage hold time", startTrigger: "STAGE_ENTER:packing", stopTrigger: "STAGE_EXIT:packing", startStageId: "packing", stopStageId: "packing", limitMinutes: 60, warnAtPercent: 80 },
];

const SIGN_STEPS = [
  { routeVersion: 1, order: 1, meaning: "INITIATOR", role: "INITIATOR", required: true },
  { routeVersion: 1, order: 2, meaning: "REVIEW", role: "HOD", required: true },
  { routeVersion: 1, order: 3, meaning: "APPROVAL", role: "QA", required: true },
];

const BARCODE_FORMATS = [
  {
    id: "fmt-rack", entity: "RACK", symbology: "CODE128", separator: "-", seqStart: 1, checkDigit: false,
    segments: [
      { order: 0, type: "LITERAL", value: "RK", pad: null },
      { order: 1, type: "LOCATION_CODE", value: null, pad: null },
      { order: 2, type: "SEQ", value: null, pad: 3 },
    ],
  },
  {
    id: "fmt-pallet", entity: "PALLET", symbology: "CODE128", separator: "-", seqStart: 1, checkDigit: false,
    segments: [
      { order: 0, type: "LITERAL", value: "PL", pad: null },
      { order: 1, type: "YEAR2", value: null, pad: null },
      { order: 2, type: "SEQ", value: null, pad: 6 },
    ],
  },
  {
    id: "fmt-binder", entity: "BINDER", symbology: "CODE128", separator: "-", seqStart: 1, checkDigit: false,
    segments: [
      { order: 0, type: "LITERAL", value: "BND", pad: null },
      { order: 1, type: "YEAR2", value: null, pad: null },
      { order: 2, type: "SEQ", value: null, pad: 5 },
    ],
  },
];

try {
  await prisma.$transaction(async (tx) => {
    // Locations + barcode allocations
    for (const loc of LOCATIONS) {
      await tx.location.upsert({
        where: { id: loc.id },
        create: { ...loc, active: true },
        update: { code: loc.code, name: loc.name, type: loc.type, departmentId: loc.departmentId, peakCrateCount: loc.peakCrateCount ?? null, active: true },
      });
    }
    for (const loc of LOCATIONS) {
      await tx.barcodeAllocation.upsert({
        where: { entityType_entityId: { entityType: "LOCATION", entityId: loc.id } },
        create: alloc("LOCATION", loc.id, loc.code),
        update: { barcode: loc.code, canonicalBarcode: loc.code.toLowerCase() },
      });
    }

    // Equipment
    for (const eq of EQUIPMENT) {
      await tx.equipment.upsert({
        where: { id: eq.id },
        create: { ...eq, active: true },
        update: { code: eq.code, name: eq.name, locationId: eq.locationId, active: true },
      });
    }

    // Racks + rows
    for (const rack of RACKS) {
      await tx.rack.upsert({
        where: { id: rack.id },
        create: { ...rack, active: true },
        update: { code: rack.code, coldRoomId: rack.coldRoomId, active: true },
      });
      await tx.barcodeAllocation.upsert({
        where: { entityType_entityId: { entityType: "RACK", entityId: rack.id } },
        create: alloc("RACK", rack.id, rack.code),
        update: { barcode: rack.code, canonicalBarcode: rack.code.toLowerCase() },
      });
      for (let n = 1; n <= 3; n++) {
        const rowId = `${rack.id}-row-${n}`;
        const rowCode = `${rack.code}-ROW-${String(n).padStart(2, "0")}`;
        await tx.rackRow.upsert({
          where: { id: rowId },
          create: { id: rowId, rackId: rack.id, rowNumber: n, code: rowCode, active: true },
          update: { rackId: rack.id, rowNumber: n, code: rowCode, active: true },
        });
        await tx.barcodeAllocation.upsert({
          where: { entityType_entityId: { entityType: "RACK_ROW", entityId: rowId } },
          create: alloc("RACK_ROW", rowId, `ROW-${rowCode}`),
          update: { barcode: `ROW-${rowCode}`, canonicalBarcode: `ROW-${rowCode}`.toLowerCase() },
        });
      }
    }

    // Pallets
    for (const pallet of PALLETS) {
      await tx.pallet.upsert({
        where: { id: pallet.id },
        create: { ...pallet, active: true },
        update: { code: pallet.code, rackId: pallet.rackId, rowId: pallet.rowId, active: true },
      });
      await tx.barcodeAllocation.upsert({
        where: { entityType_entityId: { entityType: "PALLET", entityId: pallet.id } },
        create: alloc("PALLET", pallet.id, pallet.code),
        update: { barcode: pallet.code, canonicalBarcode: pallet.code.toLowerCase() },
      });
    }

    // Workflow stages (single active version)
    await tx.workflowTransition.deleteMany({});
    await tx.workflowStageRole.deleteMany({});
    for (const stage of STAGES) {
      await tx.workflowStage.upsert({
        where: { id: stage.id },
        create: {
          id: stage.id, name: stage.name, kind: stage.kind, order: stage.order,
          remarksRequired: stage.remarksRequired, active: true, retiredAt: null,
          version: STAGE_VERSION,
        },
        update: {
          name: stage.name, kind: stage.kind, order: stage.order,
          remarksRequired: stage.remarksRequired, active: true, retiredAt: null,
          version: STAGE_VERSION,
        },
      });
    }
    for (const stage of STAGES) {
      if (stage.nextStageIds.length) {
        await tx.workflowTransition.createMany({
          data: stage.nextStageIds.map((toStageId) => ({ fromStageId: stage.id, toStageId })),
          skipDuplicates: true,
        });
      }
      await tx.workflowStageRole.createMany({
        data: stage.allowedRoles.map((role) => ({ stageId: stage.id, role })),
        skipDuplicates: true,
      });
    }

    // Hold rules
    await tx.holdRule.deleteMany({});
    for (const rule of HOLD_RULES) {
      await tx.holdRule.create({ data: { ...rule, active: true, productFilter: null } });
    }

    // Sign route
    await tx.signRouteStep.deleteMany({});
    await tx.signRouteStep.createMany({ data: SIGN_STEPS });

    // Barcode formats (TRAY already exists — leave it)
    for (const fmt of BARCODE_FORMATS) {
      await tx.barcodeFormat.upsert({
        where: { entity: fmt.entity },
        create: { ...fmt, segments: { create: fmt.segments } },
        update: { symbology: fmt.symbology, separator: fmt.separator, seqStart: fmt.seqStart, checkDigit: fmt.checkDigit },
      });
      await tx.barcodeFormatSegment.deleteMany({ where: { formatId: fmt.id } });
      await tx.barcodeFormatSegment.createMany({ data: fmt.segments.map((s) => ({ ...s, formatId: fmt.id })) });
    }

    // Barcode counters so newly generated codes continue after seeded ones
    const counters = [
      { formatId: "fmt-pallet", scopeKey: "", nextValue: 113n },
      { formatId: "fmt-rack", scopeKey: "cr-01", nextValue: 4n },
      { formatId: "fmt-rack", scopeKey: "cr-02", nextValue: 4n },
      { formatId: "fmt-binder", scopeKey: "", nextValue: 1n },
    ];
    for (const c of counters) {
      await tx.barcodeCounter.upsert({
        where: { formatId_scopeKey: { formatId: c.formatId, scopeKey: c.scopeKey } },
        create: { ...c },
        update: { nextValue: c.nextValue },
      });
    }
  });

  const counts = await Promise.all([
    prisma.location.count(), prisma.equipment.count(), prisma.rack.count(),
    prisma.rackRow.count(), prisma.pallet.count(), prisma.workflowStage.count({ where: { active: true } }),
    prisma.holdRule.count(), prisma.signRouteStep.count(), prisma.barcodeFormat.count(),
    prisma.barcodeAllocation.count(),
  ]);
  console.log("Baseline seeded. locations=%d equipment=%d racks=%d rows=%d pallets=%d stages=%d holdRules=%d signSteps=%d formats=%d allocations=%d",
    ...counts);
} finally {
  await prisma.$disconnect();
}
