// Dev-only: assign TRAY and BINDER barcode allocations to rows created by
// seed-dashboard-demo.mjs (which bypasses the issuance API), so Scan & Trace
// and Movements can resolve them. Idempotent via upsert.
// Run: node scripts/seed-tray-barcodes.mjs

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
  canonicalBarcode: barcode.toLowerCase(),
});

try {
  const trays = await prisma.productTray.findMany({
    where: { id: { startsWith: "bnd-seed-" } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  const binders = await prisma.binder.findMany({
    where: { id: { startsWith: "bnd-seed-" } },
    select: { id: true },
    orderBy: { id: "asc" },
  });

  let traySeq = 1;
  for (const t of trays) {
    const barcode = `T-26-${String(traySeq++).padStart(5, "0")}`;
    await prisma.barcodeAllocation.upsert({
      where: { entityType_entityId: { entityType: "TRAY", entityId: t.id } },
      create: alloc("TRAY", t.id, barcode),
      update: { barcode, canonicalBarcode: barcode.toLowerCase() },
    });
  }

  // BND-26-00001 is already taken by the live-created demo binder.
  let binderSeq = 2;
  for (const b of binders) {
    const barcode = `BND-26-${String(binderSeq++).padStart(5, "0")}`;
    await prisma.barcodeAllocation.upsert({
      where: { entityType_entityId: { entityType: "BINDER", entityId: b.id } },
      create: alloc("BINDER", b.id, barcode),
      update: { barcode, canonicalBarcode: barcode.toLowerCase() },
    });
  }

  await prisma.barcodeCounter.upsert({
    where: { formatId_scopeKey: { formatId: "fmt-tray", scopeKey: "" } },
    create: { formatId: "fmt-tray", scopeKey: "", nextValue: BigInt(traySeq) },
    update: { nextValue: BigInt(traySeq) },
  });
  await prisma.barcodeCounter.upsert({
    where: { formatId_scopeKey: { formatId: "fmt-binder", scopeKey: "" } },
    create: { formatId: "fmt-binder", scopeKey: "", nextValue: BigInt(binderSeq) },
    update: { nextValue: BigInt(binderSeq) },
  });

  console.log(`Allocated ${trays.length} tray + ${binders.length} binder barcodes (trays T-26-00001.., binders BND-26-00002..).`);
} finally {
  await prisma.$disconnect();
}
