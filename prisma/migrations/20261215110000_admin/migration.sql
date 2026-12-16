-- AlterTable
ALTER TABLE "Invitation" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "role" "GlobalRole" NOT NULL DEFAULT 'USER';

-- CreateIndex
CREATE INDEX "Invitation_email_expiresAt_idx" ON "Invitation"("email", "expiresAt");

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

