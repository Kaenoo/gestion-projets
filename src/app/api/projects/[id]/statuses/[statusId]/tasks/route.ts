import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitConnectedUsers, emitProjectEvent } from "@/lib/events";
import { attachmentKeysForTasks, removeAttachmentFiles } from "@/lib/task-deletion";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

type Ctx = { params: Promise<{ id: string; statusId: string }> };

/**
 * Suppression de masse cantonnée aux réglages : chef de projet ou admin global
 * uniquement. Le corps doit confirmer le nombre exact de tâches affiché à l'utilisateur.
 */
export async function DELETE(req: Request, ctx: Ctx) {
  const { id: projectId, statusId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "task.delete" });
  if ("error" in g) return g.error;

  const status = await db.status.findFirst({ where: { id: statusId, projectId }, select: { id: true, name: true } });
  if (!status) return jsonError(404, "Statut introuvable");

  const body = (await req.json().catch(() => null)) as { expectedCount?: number } | null;
  const tasks = await db.task.findMany({ where: { statusId, projectId }, select: { id: true } });
  if (typeof body?.expectedCount !== "number" || body.expectedCount !== tasks.length) {
    return jsonError(409, "Le nombre de tâches a changé, rechargez la page");
  }

  const keys = await attachmentKeysForTasks(db, tasks.map((t) => t.id));
  await db.task.deleteMany({ where: { id: { in: tasks.map((t) => t.id) } } });
  await removeAttachmentFiles(keys);
  auditLog({
    event: "tasks.bulk_deleted",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "status",
    targetId: statusId,
    meta: { projectId, statusName: status.name, deletedCount: tasks.length },
  });
  emitProjectEvent(projectId, { type: "task.bulk_deleted", actorId: g.user.id, actorName: g.user.name });
  if (tasks.length > 0) emitConnectedUsers({ type: "my_tasks.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, count: tasks.length });
}
