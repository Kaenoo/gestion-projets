import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string; fieldId: string }> };

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  options: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  beforeId: z.string().min(1).nullable().optional(),
  afterId: z.string().min(1).nullable().optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  const { id: projectId, fieldId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "project.settings" });
  if ("error" in g) return g.error;

  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const field = await db.customField.findFirst({ where: { id: fieldId, projectId } });
  if (!field) return jsonError(404, "Champ introuvable");

  if (body.data.options !== undefined && field.type === "SELECT" && body.data.options.length === 0) {
    return jsonError(400, "Ajoutez au moins une option");
  }

  await db.$transaction(async (tx) => {
    const data: { name?: string; options?: string[] } = {};
    if (body.data.name !== undefined) data.name = body.data.name;
    if (body.data.options !== undefined && field.type === "SELECT") {
      data.options = [...new Set(body.data.options)];
    }
    if (Object.keys(data).length) {
      await tx.customField.update({ where: { id: fieldId }, data });
    }

    if (body.data.beforeId !== undefined || body.data.afterId !== undefined) {
      const list = (await tx.customField.findMany({
        where: { projectId },
        select: { id: true, position: true },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      }));
      const without = list.filter((f) => f.id !== fieldId);
      const beforeIdx = body.data.beforeId ? without.findIndex((f) => f.id === body.data.beforeId) : -1;
      const afterIdx = body.data.afterId ? without.findIndex((f) => f.id === body.data.afterId) : -1;
      let index = without.length;
      if (afterIdx >= 0) index = afterIdx;
      else if (beforeIdx >= 0) index = beforeIdx + 1;
      without.splice(index, 0, { id: fieldId, position: 0 });
      for (let i = 0; i < without.length; i++) {
        await tx.customField.update({ where: { id: without[i]!.id }, data: { position: i } });
      }
    }
  });

  emitProjectEvent(projectId, { type: "field.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id: projectId, fieldId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "project.settings" });
  if ("error" in g) return g.error;

  const existing = await db.customField.findFirst({ where: { id: fieldId, projectId }, select: { id: true } });
  if (!existing) return jsonError(404, "Champ introuvable");

  await db.customField.delete({ where: { id: fieldId } });
  emitProjectEvent(projectId, { type: "field.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
