import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { emitUserEvent } from "@/lib/events";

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
  auditLog({
    event: "group.member_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "group",
    targetId: groupId,
    meta: { action: "add", userId: user.id },
  });
  emitUserEvent(user.id, { type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  emitUserEvent(user.id, { type: "my_tasks.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: groupId } = await ctx.params;
  const userId = new URL(req.url).searchParams.get("userId");
  if (!userId) return jsonError(400, "userId requis");
  await db.groupMember.deleteMany({ where: { groupId, userId } });
  auditLog({
    event: "group.member_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "group",
    targetId: groupId,
    meta: { action: "remove", userId },
  });
  emitUserEvent(userId, { type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  emitUserEvent(userId, { type: "my_tasks.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
