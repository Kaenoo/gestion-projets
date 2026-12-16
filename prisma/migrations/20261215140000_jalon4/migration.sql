-- Jalon 4 : position des champs personnalisés, contexte Inbox et configuration SMTP complète.
ALTER TABLE "CustomField" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Notification" ADD COLUMN "projectId" TEXT;
ALTER TABLE "Notification" ADD COLUMN "actorId" TEXT;
ALTER TABLE "Notification" ADD COLUMN "message" TEXT NOT NULL DEFAULT '';
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

ALTER TABLE "SmtpConfig" ADD COLUMN "enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SmtpConfig" ADD COLUMN "encryption" TEXT NOT NULL DEFAULT 'STARTTLS';
ALTER TABLE "SmtpConfig" ADD COLUMN "fromEmail" TEXT NOT NULL DEFAULT '';
