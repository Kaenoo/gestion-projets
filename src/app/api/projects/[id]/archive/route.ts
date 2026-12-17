import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent, emitUserEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };
const RestoreSchema = z.object({ taskId: z.string().min(1) });

/** Tiroir « Archives » : lecture et restauration en un clic, sans suppression. */
export async function GET(req: Request, ctx: Ctx) {
  const { id: projectId } = await ctx.params;
  const g = await withGuard(req, { projectId, action: "project.read" });
  if ("error" in g) return g.error;
  const tasks = await db.task.findMany({
    where: { projectId, isTemplate: false, archivedAt: { not: null } },
    select: {
      id: true, number: true, title: true, archivedAt: true, completedAt: true,
      status: { select: { id: true, name: true, color: true } },
    },
    orderBy: { archivedAt: "desc" },
  });
  return Response.json({ tasks });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { id: projectId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "task.update" });
  if ("error" in g) return g.error;
  const body = RestoreSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const task = await db.task.findFirst({
    where: { id: body.data.taskId, projectId, isTemplate: false, archivedAt: { not: null } },
    select: { id: true, ownerId: true, assignees: { select: { userId: true } } },
  });
  if (!task) return jsonError(404, "Tâche archivée introuvable");
  await db.task.update({ where: { id: task.id }, data: { archivedAt: null } });
  await db.activity.create({
    data: { projectId, taskId: task.id, actorId: g.user.id, field: "archivage", oldValue: "archivée", newValue: "restaurée" } as never,
  });
  emitProjectEvent(projectId, {
    type: "task.restored",
    taskId: task.id,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  emitUserEvent([task.ownerId, ...task.assignees.map((a) => a.userId)], {
    type: "my_tasks.updated",
    projectId,
    taskId: task.id,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true });
}
