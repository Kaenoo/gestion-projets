import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { bus } from "@/lib/bus";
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
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const { blockerId, blockedId } = body.data;
  if (!(await sameProject(g.projectId, blockerId, blockedId))) return jsonError(400, "Tâches invalides");

  const cycle = await db.$transaction((tx) => cycleWouldForm(blockerId, blockedId, (id) =>
    tx.dependency.findMany({ where: { blockerId: id }, select: { blockedId: true } }).then((rows) => rows.map((r) => r.blockedId)),
  ));
  if (cycle) return jsonError(409, "Cette dépendance créerait un cycle");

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
  bus.emit(g.projectId);
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const { blockerId, blockedId } = body.data;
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
  bus.emit(g.projectId);
  return Response.json({ ok: true });
}
