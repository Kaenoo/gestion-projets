import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { checkStatusDeletion, statusDeletionError } from "@/lib/status-deletion";
import { byRank, rankForNeighbors, rebalanceRanks } from "@/lib/rank";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string; statusId: string }> };

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  category: z.enum(["BACKLOG", "UNSTARTED", "STARTED", "COMPLETED", "CANCELED"]).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  wipLimit: z.number().int().min(1).max(999).nullable().optional(),
  beforeId: z.string().min(1).nullable().optional(),
  afterId: z.string().min(1).nullable().optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  const { id: projectId, statusId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "project.settings" });
  if ("error" in g) return g.error;
  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const status = await db.status.findFirst({ where: { id: statusId, projectId }, select: { id: true } });
  if (!status) return jsonError(404, "Statut introuvable");

  await db.$transaction(async (tx) => {
    const data: {
      name?: string;
      color?: string;
      category?: "BACKLOG" | "UNSTARTED" | "STARTED" | "COMPLETED" | "CANCELED";
      description?: string | null;
      wipLimit?: number | null;
    } = {};
    if (body.data.name !== undefined) data.name = body.data.name;
    if (body.data.color !== undefined) data.color = body.data.color;
    if (body.data.category !== undefined) data.category = body.data.category;
    if (body.data.description !== undefined) data.description = body.data.description;
    if (body.data.wipLimit !== undefined) data.wipLimit = body.data.wipLimit;
    await tx.status.update({ where: { id: statusId }, data });

    if (body.data.beforeId !== undefined || body.data.afterId !== undefined) {
      const list = (await tx.status.findMany({ where: { projectId }, select: { id: true, position: true } }))
        .sort((a, b) => a.position - b.position);
      const without = list.filter((s) => s.id !== statusId);
      const beforeIdx = body.data.beforeId ? without.findIndex((s) => s.id === body.data.beforeId) : -1;
      const afterIdx = body.data.afterId ? without.findIndex((s) => s.id === body.data.afterId) : -1;
      let index = without.length;
      if (afterIdx >= 0) index = afterIdx;
      else if (beforeIdx >= 0) index = beforeIdx + 1;
      without.splice(index, 0, { id: statusId, position: 0 });
      for (let i = 0; i < without.length; i++) {
        await tx.status.update({ where: { id: without[i]!.id }, data: { position: i } });
      }
    }
  });
  emitProjectEvent(projectId, { type: "status.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

const DeleteSchema = z.object({ targetStatusId: z.string().min(1).nullable().optional() });

export async function DELETE(req: Request, ctx: Ctx) {
  const { id: projectId, statusId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "project.settings" });
  if ("error" in g) return g.error;
  const body = DeleteSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const statuses = await db.status.findMany({ where: { projectId }, select: { id: true } });
  if (!statuses.some((s) => s.id === statusId)) return jsonError(404, "Statut introuvable");

  const taskCount = await db.task.count({ where: { statusId, projectId } });
  const check = checkStatusDeletion({
    statusId,
    targetStatusId: body.data.targetStatusId ?? null,
    taskCount,
    statusCount: statuses.length,
  });
  if (!check.ok) return jsonError(409, statusDeletionError(check.reason));
  if (check.plan.action === "reassign") {
    const target = await db.status.findFirst({ where: { id: check.plan.targetStatusId, projectId }, select: { id: true } });
    if (!target) return jsonError(400, "Statut cible invalide");
  }

  try {
    await db.$transaction(
      async (tx) => {
        if (check.plan.action === "reassign") {
          const affected = await tx.task.findMany({ where: { statusId }, select: { id: true } });
          await tx.task.updateMany({ where: { statusId }, data: { statusId: check.plan.targetStatusId } });
          // Évite les rangs dupliqués dans la colonne cible après réaffectation.
          const merged = (await tx.task.findMany({ where: { statusId: check.plan.targetStatusId }, select: { id: true, rank: true } })).sort(byRank);
          for (const u of rebalanceRanks(merged)) await tx.task.update({ where: { id: u.id }, data: { rank: u.rank } });
          for (const task of affected) {
            await tx.activity.create({
              data: {
                projectId,
                taskId: task.id,
                actorId: g.user.id,
                field: "statut",
                oldValue: statusId,
                newValue: check.plan.targetStatusId,
              },
            });
          }
        }
        await tx.status.delete({ where: { id: statusId } });
        const remaining = await tx.status.findMany({ where: { projectId }, select: { id: true, position: true } }).then((l) => l.sort((a, b) => a.position - b.position));
        for (let i = 0; i < remaining.length; i++) await tx.status.update({ where: { id: remaining[i]!.id }, data: { position: i } });
      },
      { isolationLevel: "Serializable" },
    );
  } catch (e) {
    const code = typeof e === "object" && e !== null && "code" in e ? (e as { code: string }).code : "";
    if (code === "P2034") return jsonError(409, "Conflit de transaction, réessayez");
    throw e;
  }
  emitProjectEvent(projectId, { type: "status.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
