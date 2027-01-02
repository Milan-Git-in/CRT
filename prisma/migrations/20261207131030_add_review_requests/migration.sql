-- CreateEnum
CREATE TYPE "ReviewKind" AS ENUM ('DELIVERY', 'HOLD_TIME');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- DropIndex
DROP INDEX "MovementEvent_at_idx";

-- CreateTable
CREATE TABLE "ReviewRequest" (
    "id" TEXT NOT NULL,
    "kind" "ReviewKind" NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "openKey" VARCHAR(600),
    "deliveryId" TEXT,
    "trayId" TEXT,
    "binderId" TEXT,
    "clockKey" VARCHAR(512),
    "subjectLabel" VARCHAR(500) NOT NULL,
    "contextLabel" VARCHAR(500),
    "requestedBy" VARCHAR(255) NOT NULL,
    "reviewerUserId" VARCHAR(255) NOT NULL,
    "remarks" TEXT NOT NULL,
    "decisionRemarks" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ReviewRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReviewRequest_openKey_key" ON "ReviewRequest"("openKey");

-- CreateIndex
CREATE INDEX "ReviewRequest_status_createdAt_idx" ON "ReviewRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ReviewRequest_reviewerUserId_status_createdAt_idx" ON "ReviewRequest"("reviewerUserId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ReviewRequest_requestedBy_createdAt_idx" ON "ReviewRequest"("requestedBy", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "ReviewRequest_deliveryId_idx" ON "ReviewRequest"("deliveryId");

-- AddForeignKey
ALTER TABLE "ReviewRequest" ADD CONSTRAINT "ReviewRequest_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "Delivery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewRequest" ADD CONSTRAINT "ReviewRequest_requestedBy_fkey" FOREIGN KEY ("requestedBy") REFERENCES "AppUser"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewRequest" ADD CONSTRAINT "ReviewRequest_reviewerUserId_fkey" FOREIGN KEY ("reviewerUserId") REFERENCES "AppUser"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;
