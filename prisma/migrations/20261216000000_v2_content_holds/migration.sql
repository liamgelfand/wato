-- CreateEnum
CREATE TYPE "HoldSource" AS ENUM ('AUTO_REPORTS', 'MODERATOR', 'STRIKE', 'SCREENING');

-- CreateTable
CREATE TABLE "ContentHold" (
    "id" TEXT NOT NULL,
    "targetType" "SafetyTargetType" NOT NULL,
    "targetId" TEXT NOT NULL,
    "source" "HoldSource" NOT NULL,
    "strikeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),

    CONSTRAINT "ContentHold_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContentHold_targetType_targetId_releasedAt_idx" ON "ContentHold"("targetType", "targetId", "releasedAt");

-- CreateIndex
CREATE INDEX "ContentHold_strikeId_idx" ON "ContentHold"("strikeId");

