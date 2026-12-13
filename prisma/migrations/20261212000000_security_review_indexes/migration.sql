-- Composite indexes for hot paths found in the security/quality review
CREATE INDEX "Notification_userId_read_createdAt_idx" ON "Notification"("userId", "read", "createdAt");
CREATE INDEX "Message_threadId_createdAt_idx" ON "Message"("threadId", "createdAt");
CREATE INDEX "Attempt_userId_challengeId_status_idx" ON "Attempt"("userId", "challengeId", "status");
