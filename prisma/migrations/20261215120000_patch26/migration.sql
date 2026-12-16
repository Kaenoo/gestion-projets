-- Patch 2.6 : cycle de vie des tâches (complétion et archivage doux).
ALTER TABLE "Project" ADD COLUMN "autoArchiveDays" INTEGER DEFAULT 30;

ALTER TABLE "Task" ADD COLUMN "completedAt" TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN "archivedAt" TIMESTAMP(3);

CREATE INDEX "Task_projectId_archivedAt_idx" ON "Task"("projectId", "archivedAt");

-- Initialise completedAt pour les tâches déjà dans une colonne terminale.
UPDATE "Task" SET "completedAt" = COALESCE("updatedAt", CURRENT_TIMESTAMP)
WHERE "archivedAt" IS NULL
  AND "statusId" IN (SELECT "id" FROM "Status" WHERE "category" IN ('COMPLETED', 'CANCELED'));
