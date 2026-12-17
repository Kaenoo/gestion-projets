import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { countActiveSpaceManagers } from "@/lib/rbac";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { emitUserEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const AddSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(["MANAGER", "MEMBER", "VIEWER"]),
});

export async function POST(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: spaceId } = await ctx.params;
  const body = AddSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const user = await db.user.findUnique({ where: { email: body.data.email }, select: { id: true } });
  if (!user) return jsonError(404, "Utilisateur introuvable");
  if (await db.space.count({ where: { id: spaceId } }) === 0) return jsonError(404, "Espace introuvable");

  const existing = await db.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId, userId: user.id } },
    select: { role: true },
  });
  if (existing?.role === "MANAGER" && body.data.role !== "MANAGER") {
    const remaining = await countActiveSpaceManagers(spaceId, { directUserId: user.id });
    if (remaining < 1) {
      return jsonError(409, "Impossible de rétrograder le dernier Chef de projet actif de l'espace");
    }
  }

  await db.spaceMember.upsert({
    where: { spaceId_userId: { spaceId, userId: user.id } },
    create: { spaceId, userId: user.id, role: body.data.role },
    update: { role: body.data.role },
  });
  auditLog({
    event: "space.member_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "space",
    targetId: spaceId,
    meta: { action: "upsert", userId: user.id, role: body.data.role },
  });
  emitUserEvent(user.id, { type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  emitUserEvent(user.id, { type: "my_tasks.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

const RoleSchema = z.object({ userId: z.string().min(1), role: z.enum(["MANAGER", "MEMBER", "VIEWER"]) });

export async function PATCH(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: spaceId } = await ctx.params;
  const body = RoleSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const existing = await db.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId, userId: body.data.userId } },
    select: { role: true },
  });
  if (!existing) return jsonError(404, "Membre introuvable dans cet espace");
  if (existing.role === "MANAGER" && body.data.role !== "MANAGER") {
    const remaining = await countActiveSpaceManagers(spaceId, { directUserId: body.data.userId });
    if (remaining < 1) {
      return jsonError(409, "Impossible de rétrograder le dernier Chef de projet actif de l'espace");
    }
  }

  await db.spaceMember.update({
    where: { spaceId_userId: { spaceId, userId: body.data.userId } },
    data: { role: body.data.role },
  });
  auditLog({
    event: "space.member_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "space",
    targetId: spaceId,
    meta: { action: "update", userId: body.data.userId, role: body.data.role },
  });
  emitUserEvent(body.data.userId, { type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: spaceId } = await ctx.params;
  const userId = new URL(req.url).searchParams.get("userId");
  if (!userId) return jsonError(400, "userId requis");

  const existing = await db.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId, userId } },
    select: { role: true },
  });
  if (existing?.role === "MANAGER") {
    const remaining = await countActiveSpaceManagers(spaceId, { directUserId: userId });
    if (remaining < 1) {
      return jsonError(409, "Impossible de retirer le dernier Chef de projet actif de l'espace");
    }
  }

  await db.spaceMember.deleteMany({ where: { spaceId, userId } });
  auditLog({
    event: "space.member_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "space",
    targetId: spaceId,
    meta: { action: "remove", userId },
  });
  emitUserEvent(userId, { type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  emitUserEvent(userId, { type: "my_tasks.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
