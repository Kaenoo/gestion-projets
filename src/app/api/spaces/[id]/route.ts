import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitConnectedUsers } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const PatchSchema = z.object({ name: z.string().trim().min(1).max(100) });

export async function PATCH(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id } = await ctx.params;
  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Nom invalide");

  const existing = await db.space.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return jsonError(404, "Espace introuvable");

  const space = await db.space.update({ where: { id }, data: { name: body.data.name } });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, space });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id } = await ctx.params;

  const space = await db.space.findUnique({
    where: { id },
    select: { id: true, _count: { select: { projects: true } } },
  });
  if (!space) return jsonError(404, "Espace introuvable");
  if (space._count.projects > 0) {
    return jsonError(409, "Impossible de supprimer un espace qui contient encore des projets");
  }

  await db.space.delete({ where: { id } });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
