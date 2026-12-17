import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";
import { projectCollaboratorIds } from "@/lib/project-users";
import { extractMentionedUserIds, notifyUsers } from "@/lib/notifications";

type Ctx = { params: Promise<{ taskId: string }> };

const Schema = z.object({ body: z.string().trim().min(1).max(10_000) });

export async function POST(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true, action: "comment.write" });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  await db.$transaction(async (tx) => {
    await tx.comment.create({ data: { taskId, authorId: g.user.id, body: body.data.body } });
    await tx.activity.create({
      data: { projectId: g.projectId, taskId, actorId: g.user.id, field: "commentaire", newValue: body.data.body.slice(0, 500) },
    });
  });
  emitProjectEvent(g.projectId, {
    type: "comment.created",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });

  const [meta, collabIds] = await Promise.all([
    db.task.findUnique({
      where: { id: taskId },
      select: {
        number: true,
        title: true,
        ownerId: true,
        project: { select: { name: true } },
        assignees: { select: { userId: true } },
      },
    }),
    projectCollaboratorIds(g.projectId),
  ]);
  if (meta) {
    const collabs = await db.user.findMany({
      where: { id: { in: [...collabIds] }, disabled: false },
      select: { id: true, name: true, email: true },
    });
    const mentioned = extractMentionedUserIds(body.data.body, collabs);
    if (mentioned.length) {
      await notifyUsers({
        type: "MENTION",
        projectId: g.projectId,
        taskId,
        actorId: g.user.id,
        recipientIds: mentioned,
        subject: `Mention sur #${meta.number} ${meta.title}`,
        message: `${g.user.name} vous a mentionné sur #${meta.number} « ${meta.title} » (${meta.project.name}) : ${body.data.body.slice(0, 140)}`,
      }).catch(() => {});
    }
    const mentionedSet = new Set(mentioned);
    const watchers = [meta.ownerId, ...meta.assignees.map((a) => a.userId)].filter((id) => !mentionedSet.has(id));
    if (watchers.length) {
      await notifyUsers({
        type: "COMMENT",
        projectId: g.projectId,
        taskId,
        actorId: g.user.id,
        recipientIds: watchers,
        subject: `Nouveau commentaire sur #${meta.number} ${meta.title}`,
        message: `${g.user.name} a commenté #${meta.number} « ${meta.title} » (${meta.project.name}) : ${body.data.body.slice(0, 140)}`,
      }).catch(() => {});
    }
  }

  return Response.json({ ok: true });
}
