import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { countActiveProjectManagers } from "@/lib/rbac";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { emitConnectedUsers, emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const Schema = z.object({
  groupId: z.string().min(1),
  role: z.enum(["MANAGER", "MEMBER", "VIEWER"]),
});

export async function GET(req: Request, ctx: Ctx) {
  const { id: projectId } = await ctx.params;
  const g = await withGuard(req, { projectId, action: "project.members" });
  if ("error" in g) return g.error;
  const [groupMembers, allGroups] = await Promise.all([
    db.projectGroupMember.findMany({
      where: { projectId },
      include: { group: { select: { id: true, name: true, description: true, _count: { select: { members: true } } } } },
      orderBy: { group: { name: "asc" } },
    }),
    db.group.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, description: true, _count: { select: { members: true } } },
    }),
  ]);
  return Response.json({ groupMembers, allGroups });
}

export async function POST(req: Request, ctx: Ctx) {
  const { id: projectId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "project.members" });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const group = await db.group.findUnique({ where: { id: body.data.groupId }, select: { id: true } });
  if (!group) return jsonError(404, "Groupe introuvable");

  const existing = await db.projectGroupMember.findUnique({
    where: { projectId_groupId: { projectId, groupId: group.id } },
    select: { role: true },
  });
  if (existing?.role === "MANAGER" && body.data.role !== "MANAGER") {
    const remaining = await countActiveProjectManagers(projectId, { projectGroupId: group.id });
    if (remaining < 1) {
      return jsonError(409, "Impossible de rétrograder le dernier Chef de projet actif");
    }
  }

  await db.projectGroupMember.upsert({
    where: { projectId_groupId: { projectId, groupId: group.id } },
    create: { projectId, groupId: group.id, role: body.data.role },
    update: { role: body.data.role },
  });
  auditLog({
    event: "project.group_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "project",
    targetId: projectId,
    meta: { action: "upsert", groupId: group.id, role: body.data.role },
  });
  emitProjectEvent(projectId, { type: "project.members_updated", actorId: g.user.id, actorName: g.user.name });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id: projectId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "project.members" });
  if ("error" in g) return g.error;
  const groupId = new URL(req.url).searchParams.get("groupId");
  if (!groupId) return jsonError(400, "groupId requis");

  const existing = await db.projectGroupMember.findUnique({
    where: { projectId_groupId: { projectId, groupId } },
    select: { role: true },
  });
  if (existing?.role === "MANAGER") {
    const remaining = await countActiveProjectManagers(projectId, { projectGroupId: groupId });
    if (remaining < 1) {
      return jsonError(409, "Impossible de retirer le dernier Chef de projet actif");
    }
  }

  await db.projectGroupMember.deleteMany({ where: { projectId, groupId } });
  auditLog({
    event: "project.group_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "project",
    targetId: projectId,
    meta: { action: "remove", groupId },
  });
  emitProjectEvent(projectId, { type: "project.members_updated", actorId: g.user.id, actorName: g.user.name });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
