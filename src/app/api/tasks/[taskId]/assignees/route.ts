import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent, emitUserEvent } from "@/lib/events";
import { isProjectCollaborator } from "@/lib/project-users";
import { notifyUsers } from "@/lib/notifications";

type Ctx = { params: Promise<{ taskId: string }> };

const Schema = z.object({ userIds: z.array(z.string().min(1)).max(50) });

export async function PUT(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const wanted = [...new Set(body.data.userIds)];
  for (const userId of wanted) {
    if (!(await isProjectCollaborator(g.projectId, userId))) return jsonError(400, "Collaborateur invalide");
  }

  const current = await db.taskAssignee.findMany({ where: { taskId }, select: { userId: true } });
  const currentIds = new Set(current.map((a) => a.userId));
  const added = wanted.filter((id) => !currentIds.has(id));
  const removed = [...currentIds].filter((id) => !wanted.includes(id));

  await db.$transaction(async (tx) => {
    if (removed.length) await tx.taskAssignee.deleteMany({ where: { taskId, userId: { in: removed } } });
    if (added.length) await tx.taskAssignee.createMany({ data: added.map((userId) => ({ taskId, userId })), skipDuplicates: true });
    for (const userId of added) {
      await tx.activity.create({ data: { projectId: g.projectId, taskId, actorId: g.user.id, field: "assignation", newValue: userId } });
    }
    for (const userId of removed) {
      await tx.activity.create({ data: { projectId: g.projectId, taskId, actorId: g.user.id, field: "assignation", oldValue: userId } });
    }
  });
  emitProjectEvent(g.projectId, {
    type: "task.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  emitUserEvent([...added, ...removed], {
    type: "my_tasks.updated",
    projectId: g.projectId,
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  if (added.length) {
    const meta = await db.task.findUnique({
      where: { id: taskId },
      select: { number: true, title: true, project: { select: { name: true } } },
    });
    if (meta) {
      await notifyUsers({
        type: "ASSIGNED",
        projectId: g.projectId,
        taskId,
        actorId: g.user.id,
        recipientIds: added,
        subject: `Tâche assignée : #${meta.number} ${meta.title}`,
        message: `${g.user.name} vous a assigné la tâche #${meta.number} « ${meta.title} » (${meta.project.name}).`,
      }).catch(() => {});
    }
  }
  return Response.json({ ok: true });
}
