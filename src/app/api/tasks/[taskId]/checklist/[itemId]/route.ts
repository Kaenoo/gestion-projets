import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";
import { activityJson } from "@/lib/task-fields";

type Ctx = { params: Promise<{ taskId: string; itemId: string }> };

const Schema = z.object({
  label: z.string().trim().min(1).max(200).optional(),
  done: z.boolean().optional(),
}).refine((v) => v.label !== undefined || v.done !== undefined, "Aucun champ fourni");

export async function PATCH(req: Request, ctx: Ctx) {
  const { taskId, itemId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const item = await db.checklistItem.findFirst({ where: { id: itemId, taskId }, select: { id: true, done: true, label: true } });
  if (!item) return jsonError(404, "Élément introuvable");
  await db.checklistItem.update({ where: { id: itemId }, data: body.data });
  await db.activity.create({
    data: {
      projectId: g.projectId,
      taskId,
      actorId: g.user.id,
      field: "checklist",
      oldValue: activityJson(body.data.done !== undefined ? item.done : item.label),
      newValue: activityJson(body.data.done ?? body.data.label ?? null),
    },
  });
  emitProjectEvent(g.projectId, {
    type: "checklist.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { taskId, itemId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;
  const item = await db.checklistItem.findFirst({ where: { id: itemId, taskId }, select: { label: true } });
  if (!item) return jsonError(404, "Élément introuvable");
  await db.checklistItem.delete({ where: { id: itemId } });
  await db.activity.create({
    data: { projectId: g.projectId, taskId, actorId: g.user.id, field: "checklist", oldValue: activityJson(item.label), newValue: activityJson(null) },
  });
  emitProjectEvent(g.projectId, {
    type: "checklist.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true });
}
