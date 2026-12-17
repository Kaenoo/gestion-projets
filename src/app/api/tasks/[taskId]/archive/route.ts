import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent, emitUserEvent } from "@/lib/events";

type Ctx = { params: Promise<{ taskId: string }> };
const Schema = z.object({ archived: z.boolean() });

/** Archivage doux : aucune suppression, la tâche reste consultable et restaurable. */
export async function PATCH(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const task = await db.task.findUnique({
    where: { id: taskId },
    select: { archivedAt: true, ownerId: true, assignees: { select: { userId: true } } },
  });
  if (!task) return jsonError(404, "Tâche introuvable");
  const archivedAt = body.data.archived ? new Date() : null;
  if (!!task.archivedAt === !!archivedAt) return Response.json({ ok: true });
  await db.task.update({ where: { id: taskId }, data: { archivedAt } });
  await db.activity.create({
    data: {
      projectId: g.projectId,
      taskId,
      actorId: g.user.id,
      field: "archivage",
      oldValue: task.archivedAt ? task.archivedAt.toISOString() : "active",
      newValue: archivedAt ? archivedAt.toISOString() : "restaurée",
    },
  });
  emitProjectEvent(g.projectId, {
    type: archivedAt ? "task.archived" : "task.restored",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  emitUserEvent([task.ownerId, ...task.assignees.map((a) => a.userId)], {
    type: "my_tasks.updated",
    projectId: g.projectId,
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true });
}
