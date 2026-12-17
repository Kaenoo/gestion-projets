import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitConnectedUsers, emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string; statusId: string }> };

/** Archive douce de toutes les tâches actives d'une colonne (MEMBER / MANAGER). */
export async function POST(req: Request, ctx: Ctx) {
  const { id: projectId, statusId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "task.update" });
  if ("error" in g) return g.error;

  const status = await db.status.findFirst({ where: { id: statusId, projectId }, select: { id: true } });
  if (!status) return jsonError(404, "Statut introuvable");

  const now = new Date();
  const result = await db.task.updateMany({
    where: { projectId, statusId, isTemplate: false, archivedAt: null },
    data: { archivedAt: now },
  });
  emitProjectEvent(projectId, { type: "task.bulk_archived", actorId: g.user.id, actorName: g.user.name });
  if (result.count > 0) emitConnectedUsers({ type: "my_tasks.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, count: result.count });
}
