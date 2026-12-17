import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { userCan } from "@/lib/permissions";
import { emitProjectEvent } from "@/lib/events";
import { formatDuration } from "@/lib/duration";

type Ctx = { params: Promise<{ taskId: string; entryId: string }> };

export async function DELETE(req: Request, ctx: Ctx) {
  const { taskId, entryId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true, action: "time.write" });
  if ("error" in g) return g.error;

  const entry = await db.timeEntry.findFirst({ where: { id: entryId, taskId } });
  if (!entry) return jsonError(404, "Entrée introuvable");

  const isManager = await userCan(g.user, g.projectId, "project.settings");
  if (entry.userId !== g.user.id && !isManager) {
    return jsonError(403, "Vous ne pouvez supprimer que vos propres saisies");
  }

  await db.$transaction(async (tx) => {
    await tx.timeEntry.delete({ where: { id: entryId } });
    await tx.activity.create({
      data: {
        projectId: g.projectId,
        taskId,
        actorId: g.user.id,
        field: "temps passé",
        oldValue: formatDuration(entry.minutes),
      },
    });
  });

  emitProjectEvent(g.projectId, {
    type: "time.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true });
}
