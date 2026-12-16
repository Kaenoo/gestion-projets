import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";

type Ctx = { params: Promise<{ id: string }> };

const Schema = z.object({ userId: z.string().min(1) });

export async function POST(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: groupId } = await ctx.params;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const [group, user] = await Promise.all([
    db.group.findUnique({ where: { id: groupId }, select: { id: true } }),
    db.user.findUnique({ where: { id: body.data.userId }, select: { id: true, disabled: true } }),
  ]);
  if (!group) return jsonError(404, "Groupe introuvable");
  if (!user) return jsonError(404, "Utilisateur introuvable");
  if (user.disabled) return jsonError(409, "Impossible d'ajouter un utilisateur désactivé");

  await db.groupMember.upsert({
    where: { groupId_userId: { groupId, userId: user.id } },
    create: { groupId, userId: user.id },
    update: {},
  });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: groupId } = await ctx.params;
  const userId = new URL(req.url).searchParams.get("userId");
  if (!userId) return jsonError(400, "userId requis");
  await db.groupMember.deleteMany({ where: { groupId, userId } });
  return Response.json({ ok: true });
}
