import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string; tagId: string }> };

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
}).refine((v) => Object.keys(v).length > 0, "Aucun champ fourni");

function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "P2002";
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { id, tagId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;
  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const tag = await db.tag.findFirst({ where: { id: tagId, projectId: id }, select: { id: true } });
  if (!tag) return jsonError(404, "Étiquette introuvable");
  try {
    const updated = await db.tag.update({
      where: { id: tagId },
      data: body.data,
      select: { id: true, name: true, color: true },
    });
    emitProjectEvent(id, { type: "tag.updated", actorId: g.user.id, actorName: g.user.name });
    return Response.json({ ok: true, tag: updated });
  } catch (e) {
    if (isUniqueViolation(e)) return jsonError(409, "Étiquette déjà existante");
    throw e;
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id, tagId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;
  const tag = await db.tag.findFirst({ where: { id: tagId, projectId: id }, select: { id: true } });
  if (!tag) return jsonError(404, "Étiquette introuvable");
  await db.tag.delete({ where: { id: tagId } });
  emitProjectEvent(id, { type: "tag.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
