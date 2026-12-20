-- Open challenges: attempts no longer need the giver's confirmation.
-- PENDING_CONFIRMATION / CONFIRMED -> POSTED, DISPUTED -> REMOVED.
ALTER TYPE "NotificationType" ADD VALUE 'CHALLENGE_INVITE';

CREATE TYPE "DareAttemptStatus_new" AS ENUM ('UPLOADING', 'PROCESSING', 'POSTED', 'REMOVED', 'FAILED');

ALTER TABLE "DareAttempt" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "DareAttempt" ALTER COLUMN "status" TYPE "DareAttemptStatus_new" USING (
  CASE "status"::text
    WHEN 'PENDING_CONFIRMATION' THEN 'POSTED'
    WHEN 'CONFIRMED' THEN 'POSTED'
    WHEN 'DISPUTED' THEN 'REMOVED'
    ELSE "status"::text
  END
)::"DareAttemptStatus_new";
ALTER TABLE "DareAttempt" ALTER COLUMN "status" SET DEFAULT 'UPLOADING';

DROP TYPE "DareAttemptStatus";
ALTER TYPE "DareAttemptStatus_new" RENAME TO "DareAttemptStatus";


-- Challenges stay open for more attempts until they expire or are canceled.
UPDATE "Dare" SET "status" = 'OPEN' WHERE "status" = 'COMPLETED';

CREATE TYPE "DareStatus_new" AS ENUM ('OPEN', 'CANCELED');
ALTER TABLE "Dare" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Dare" ALTER COLUMN "status" TYPE "DareStatus_new" USING "status"::text::"DareStatus_new";
ALTER TABLE "Dare" ALTER COLUMN "status" SET DEFAULT 'OPEN';
DROP TYPE "DareStatus";
ALTER TYPE "DareStatus_new" RENAME TO "DareStatus";
