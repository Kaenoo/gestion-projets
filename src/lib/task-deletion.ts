import type { Prisma } from "@prisma/client";
import { deleteAttachmentFile } from "./attachment-storage";

/** Clés des fichiers à supprimer, collectées dans la transaction avant suppression. */
export async function attachmentKeysForTasks(
  tx: Prisma.TransactionClient,
  taskIds: string[],
): Promise<string[]> {
  if (!taskIds.length) return [];
  const rows = await tx.attachment.findMany({
    where: { taskId: { in: taskIds } },
    select: { storageKey: true },
  });
  return rows.map((r) => r.storageKey);
}

/** Suppression disque idempotente, toujours après validation de la transaction. */
export async function removeAttachmentFiles(keys: string[]): Promise<void> {
  await Promise.all(keys.map((key) => deleteAttachmentFile(key)));
}
