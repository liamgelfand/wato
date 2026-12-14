-- CreateEnum
CREATE TYPE "DareCategory" AS ENUM ('FUNNY', 'FITNESS', 'SKILL', 'CREATIVE', 'FOOD', 'SOCIAL', 'OUTDOORS');

-- CreateEnum
CREATE TYPE "DareStatus" AS ENUM ('OPEN', 'COMPLETED', 'CANCELED');

-- CreateEnum
CREATE TYPE "DareResponseType" AS ENUM ('ACCEPTED', 'DECLINED');

-- CreateEnum
CREATE TYPE "DareAttemptStatus" AS ENUM ('UPLOADING', 'PROCESSING', 'PENDING_CONFIRMATION', 'CONFIRMED', 'DISPUTED', 'FAILED');

-- CreateEnum
CREATE TYPE "ClipStatus" AS ENUM ('AWAITING_UPLOAD', 'PROCESSING', 'READY', 'FAILED', 'REJECTED');

-- CreateTable
CREATE TABLE "Dare" (
    "id" TEXT NOT NULL,
    "giverId" TEXT NOT NULL,
    "targetUserId" TEXT,
    "groupId" TEXT,
    "templateId" TEXT,
    "title" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "category" "DareCategory" NOT NULL,
    "status" "DareStatus" NOT NULL DEFAULT 'OPEN',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Dare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DareResponse" (
    "id" TEXT NOT NULL,
    "dareId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "response" "DareResponseType" NOT NULL,
    "respondedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DareResponse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DareAttempt" (
    "id" TEXT NOT NULL,
    "dareId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "DareAttemptStatus" NOT NULL DEFAULT 'UPLOADING',
    "postedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "decisionReason" VARCHAR(40),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DareAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Clip" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "streamUid" TEXT NOT NULL,
    "status" "ClipStatus" NOT NULL DEFAULT 'AWAITING_UPLOAD',
    "uploadExpiresAt" TIMESTAMP(3) NOT NULL,
    "durationSec" DOUBLE PRECISION,
    "failureCode" TEXT,
    "pendingPosterKey" TEXT,
    "posterKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readyAt" TIMESTAMP(3),

    CONSTRAINT "Clip_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Dare_giverId_createdAt_idx" ON "Dare"("giverId", "createdAt");

-- CreateIndex
CREATE INDEX "Dare_targetUserId_createdAt_idx" ON "Dare"("targetUserId", "createdAt");

-- CreateIndex
CREATE INDEX "Dare_groupId_createdAt_idx" ON "Dare"("groupId", "createdAt");

-- CreateIndex
CREATE INDEX "DareResponse_userId_idx" ON "DareResponse"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "DareResponse_dareId_userId_key" ON "DareResponse"("dareId", "userId");

-- CreateIndex
CREATE INDEX "DareAttempt_userId_idx" ON "DareAttempt"("userId");

-- CreateIndex
CREATE INDEX "DareAttempt_postedAt_id_idx" ON "DareAttempt"("postedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DareAttempt_dareId_userId_key" ON "DareAttempt"("dareId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "Clip_attemptId_key" ON "Clip"("attemptId");

-- CreateIndex
CREATE UNIQUE INDEX "Clip_streamUid_key" ON "Clip"("streamUid");

-- AddForeignKey
ALTER TABLE "Dare" ADD CONSTRAINT "Dare_giverId_fkey" FOREIGN KEY ("giverId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dare" ADD CONSTRAINT "Dare_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dare" ADD CONSTRAINT "Dare_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DareResponse" ADD CONSTRAINT "DareResponse_dareId_fkey" FOREIGN KEY ("dareId") REFERENCES "Dare"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DareResponse" ADD CONSTRAINT "DareResponse_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DareAttempt" ADD CONSTRAINT "DareAttempt_dareId_fkey" FOREIGN KEY ("dareId") REFERENCES "Dare"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DareAttempt" ADD CONSTRAINT "DareAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Clip" ADD CONSTRAINT "Clip_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "DareAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
