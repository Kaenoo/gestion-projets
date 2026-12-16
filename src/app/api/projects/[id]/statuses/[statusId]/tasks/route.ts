import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { bus } from "@/lib/bus";
import { attachmentKeysForTasks, removeAttachmentFiles } from "@/lib/task-deletion";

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
  bus.emit(projectId);
  return Response.json({ ok: true, count: tasks.length });
}
