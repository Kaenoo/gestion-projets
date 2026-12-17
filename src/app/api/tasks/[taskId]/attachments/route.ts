import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { storeAttachment } from "@/lib/attachment-storage";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ taskId: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true, action: "file.write" });
  if ("error" in g) return g.error;

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return jsonError(400, "Fichier manquant");
  const stored = await storeAttachment(file);
  if (!stored.ok) return jsonError(400, stored.reason);

  const attachment = await db.$transaction(async (tx) => {
    const created = await tx.attachment.create({
      data: {
        taskId,
        uploaderId: g.user.id,
        fileName: stored.value.fileName,
        storageKey: stored.value.storageKey,
        mimeType: stored.value.mimeType,
        size: stored.value.size,
      },
      select: { id: true },
    });
    await tx.activity.create({
      data: { projectId: g.projectId, taskId, actorId: g.user.id, field: "pièce jointe", newValue: stored.value.fileName },
    });
    return created;
  });
  emitProjectEvent(g.projectId, {
    type: "attachment.created",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true, id: attachment.id });
}
