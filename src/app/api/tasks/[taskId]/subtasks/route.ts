import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent, emitUserEvent } from "@/lib/events";
import { byRank } from "@/lib/rank";

type Ctx = { params: Promise<{ taskId: string }> };

const Schema = z.object({ title: z.string().trim().min(1).max(300), statusId: z.string().min(1).optional() });

export async function POST(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const parent = await db.task.findUnique({ where: { id: taskId }, select: { statusId: true, isTemplate: true } });
  if (!parent) return jsonError(404, "Tâche introuvable");
  const statusId = body.data.statusId ?? parent.statusId;
  if (!(await db.status.findFirst({ where: { id: statusId, projectId: g.projectId }, select: { id: true } }))) {
    return jsonError(400, "Statut invalide");
  }

  const child = await db.$transaction(async (tx) => {
    const { taskSeq } = await tx.project.update({
      where: { id: g.projectId },
      data: { taskSeq: { increment: 1 } },
      select: { taskSeq: true },
    });
    const last = (await tx.task.findMany({ where: { statusId }, select: { rank: true } })).sort(byRank).at(-1);
    const created = await tx.task.create({
      data: {
        projectId: g.projectId,
        statusId,
        parentId: taskId,
        number: taskSeq,
        title: body.data.title,
        ownerId: g.user.id,
        isTemplate: parent.isTemplate,
        rank: generateKeyBetween(last?.rank ?? null, null),
      },
      select: { id: true, number: true },
    });
    await tx.activity.create({
      data: { projectId: g.projectId, taskId, actorId: g.user.id, field: "sous-tâche", newValue: body.data.title },
    });
    await tx.activity.create({
      data: { projectId: g.projectId, taskId: created.id, actorId: g.user.id, field: "création", newValue: body.data.title },
    });
    return created;
  });
  emitProjectEvent(g.projectId, {
    type: "subtask.created",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  emitUserEvent(g.user.id, {
    type: "my_tasks.updated",
    projectId: g.projectId,
    taskId: child.id,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true, id: child.id, number: child.number });
}
