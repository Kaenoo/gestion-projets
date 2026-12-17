import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string; epicId: string }> };

const Schema = z.object({ title: z.string().trim().min(1).max(200) });

export async function PATCH(req: Request, ctx: Ctx) {
  const { id, epicId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const epic = await db.epic.findFirst({ where: { id: epicId, projectId: id }, select: { id: true } });
  if (!epic) return jsonError(404, "Epic introuvable");
  await db.epic.update({ where: { id: epicId }, data: { title: body.data.title } });
  emitProjectEvent(id, { type: "epic.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

/** La suppression détache les tâches (epicId mis à null par la base), elle ne les supprime pas. */
export async function DELETE(req: Request, ctx: Ctx) {
  const { id, epicId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;
  const epic = await db.epic.findFirst({ where: { id: epicId, projectId: id }, select: { id: true } });
  if (!epic) return jsonError(404, "Epic introuvable");
  await db.epic.delete({ where: { id: epicId } });
  emitProjectEvent(id, { type: "epic.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
