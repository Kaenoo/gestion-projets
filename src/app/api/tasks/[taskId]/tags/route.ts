import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";
import { activityJson } from "@/lib/task-fields";

type Ctx = { params: Promise<{ taskId: string }> };

const Schema = z.object({ tagIds: z.array(z.string().min(1)).max(30) });

export async function PUT(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const tagIds = [...new Set(body.data.tagIds)];

  const tags = tagIds.length
    ? await db.tag.findMany({ where: { id: { in: tagIds }, projectId: g.projectId }, select: { id: true, name: true } })
    : [];
  if (tags.length !== tagIds.length) return jsonError(400, "Étiquette invalide");

  const current = await db.task.findUnique({ where: { id: taskId }, select: { tags: { select: { id: true } } } });
  const currentIds = new Set(current?.tags.map((t) => t.id) ?? []);
  const added = tags.filter((t) => !currentIds.has(t.id));
  const removed = [...currentIds].filter((id) => !tagIds.includes(id));

  await db.$transaction(async (tx) => {
    await tx.task.update({ where: { id: taskId }, data: { tags: { set: tagIds.map((id) => ({ id })) } } });
    for (const tag of added) {
      await tx.activity.create({ data: { projectId: g.projectId, taskId, actorId: g.user.id, field: "étiquette", newValue: activityJson(tag.name) } });
    }
    if (removed.length) {
      const oldTags = await tx.tag.findMany({ where: { id: { in: removed } }, select: { name: true } });
      for (const tag of oldTags) {
        await tx.activity.create({ data: { projectId: g.projectId, taskId, actorId: g.user.id, field: "étiquette", oldValue: activityJson(tag.name), newValue: activityJson(null) } });
      }
    }
  });
  emitProjectEvent(g.projectId, {
    type: "task.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true });
}
