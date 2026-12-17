import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";
import { cycleWouldForm } from "@/lib/dependencies";
import { activityJson } from "@/lib/task-fields";

type Ctx = { params: Promise<{ taskId: string }> };

const Schema = z.object({
  blockerId: z.string().min(1),
  blockedId: z.string().min(1),
});

async function sameProject(projectId: string, blockerId: string, blockedId: string): Promise<boolean> {
  const count = await db.task.count({ where: { projectId, id: { in: [blockerId, blockedId] } } });
  return count === (blockerId === blockedId ? 1 : 2);
}

export async function POST(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;

  const project = await db.project.findUnique({ where: { id: g.projectId }, select: { depsEnabled: true } });
  if (!project?.depsEnabled) return jsonError(400, "Le module Dépendances n'est pas activé pour ce projet");

  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const { blockerId, blockedId } = body.data;
  if (blockerId !== taskId && blockedId !== taskId) return jsonError(400, "Dépendance non rattachée à cette tâche");
  if (!(await sameProject(g.projectId, blockerId, blockedId))) return jsonError(400, "Tâches invalides");

  const cycle = await db.$transaction((tx) => cycleWouldForm(blockerId, blockedId, (id) =>
    tx.dependency.findMany({ where: { blockerId: id }, select: { blockedId: true } }).then((rows) => rows.map((r) => r.blockedId)),
  ));
  if (cycle) return jsonError(409, "Cette dépendance créerait un cycle");

  try {
    await db.$transaction(async (tx) => {
      await tx.dependency.create({ data: { blockerId, blockedId } });
      await tx.activity.create({
        data: {
          projectId: g.projectId,
          taskId,
          actorId: g.user.id,
          field: "dépendance",
          newValue: activityJson(`${blockerId} bloque ${blockedId}`),
        },
      });
    });
  } catch (e) {
    const code = typeof e === "object" && e !== null && "code" in e ? (e as { code: string }).code : "";
    if (code === "P2002") return jsonError(409, "Cette dépendance existe déjà");
    throw e;
  }
  emitProjectEvent(g.projectId, {
    type: "dependency.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const { blockerId, blockedId } = body.data;
  if (blockerId !== taskId && blockedId !== taskId) return jsonError(400, "Dépendance non rattachée à cette tâche");
  if (!(await sameProject(g.projectId, blockerId, blockedId))) return jsonError(400, "Tâches invalides");

  await db.$transaction(async (tx) => {
    await tx.dependency.deleteMany({ where: { blockerId, blockedId } });
    await tx.activity.create({
      data: {
        projectId: g.projectId,
        taskId,
        actorId: g.user.id,
        field: "dépendance",
        oldValue: activityJson(`${blockerId} bloque ${blockedId}`),
        newValue: activityJson(null),
      },
    });
  });
  emitProjectEvent(g.projectId, {
    type: "dependency.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true });
}
