-- Durcissement des sessions : expiration absolue (createdAt) + index userId pour révocation rapide.
ALTER TABLE "Session" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "Session_userId_idx" ON "Session"("userId");
