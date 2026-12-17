import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { countActiveSpaceManagers } from "@/lib/rbac";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { emitConnectedUsers } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const Schema = z.object({
  groupId: z.string().min(1),
  role: z.enum(["MANAGER", "MEMBER", "VIEWER"]),
});

export async function POST(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: spaceId } = await ctx.params;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const [space, group] = await Promise.all([
    db.space.findUnique({ where: { id: spaceId }, select: { id: true } }),
    db.group.findUnique({ where: { id: body.data.groupId }, select: { id: true } }),
  ]);
  if (!space) return jsonError(404, "Espace introuvable");
  if (!group) return jsonError(404, "Groupe introuvable");

  const existing = await db.spaceGroupMember.findUnique({
    where: { spaceId_groupId: { spaceId, groupId: group.id } },
    select: { role: true },
  });
  if (existing?.role === "MANAGER" && body.data.role !== "MANAGER") {
    const remaining = await countActiveSpaceManagers(spaceId, { spaceGroupId: group.id });
    if (remaining < 1) {
      return jsonError(409, "Impossible de rétrograder le dernier Chef de projet actif de l'espace");
    }
  }

  await db.spaceGroupMember.upsert({
    where: { spaceId_groupId: { spaceId, groupId: group.id } },
    create: { spaceId, groupId: group.id, role: body.data.role },
    update: { role: body.data.role },
  });
  auditLog({
    event: "space.group_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "space",
    targetId: spaceId,
    meta: { action: "upsert", groupId: group.id, role: body.data.role },
  });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: spaceId } = await ctx.params;
  const groupId = new URL(req.url).searchParams.get("groupId");
  if (!groupId) return jsonError(400, "groupId requis");

  const existing = await db.spaceGroupMember.findUnique({
    where: { spaceId_groupId: { spaceId, groupId } },
    select: { role: true },
  });
  if (existing?.role === "MANAGER") {
    const remaining = await countActiveSpaceManagers(spaceId, { spaceGroupId: groupId });
    if (remaining < 1) {
      return jsonError(409, "Impossible de retirer le dernier Chef de projet actif de l'espace");
    }
  }

  await db.spaceGroupMember.deleteMany({ where: { spaceId, groupId } });
  auditLog({
    event: "space.group_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "space",
    targetId: spaceId,
    meta: { action: "remove", groupId },
  });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
