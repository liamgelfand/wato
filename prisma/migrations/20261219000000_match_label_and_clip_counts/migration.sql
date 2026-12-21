-- Soft "matches challenge" hint on an attempt, and group-only "counts" marks.
CREATE TYPE "MatchLabel" AS ENUM ('MATCHES', 'UNSURE');

ALTER TABLE "DareAttempt" ADD COLUMN "matchLabel" "MatchLabel";

CREATE TABLE "ClipCount" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClipCount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClipCount_attemptId_userId_key" ON "ClipCount"("attemptId", "userId");
CREATE INDEX "ClipCount_userId_idx" ON "ClipCount"("userId");

ALTER TABLE "ClipCount" ADD CONSTRAINT "ClipCount_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "DareAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClipCount" ADD CONSTRAINT "ClipCount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
