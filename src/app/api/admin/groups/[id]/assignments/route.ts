import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { countActiveProjectManagers, countActiveSpaceManagers } from "@/lib/rbac";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { emitConnectedUsers, emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const Schema = z.object({
  target: z.enum(["project", "space"]),
  targetId: z.string().min(1),
  role: z.enum(["MANAGER", "MEMBER", "VIEWER"]),
});

export async function POST(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: groupId } = await ctx.params;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  if (!(await db.group.findUnique({ where: { id: groupId }, select: { id: true } }))) {
    return jsonError(404, "Groupe introuvable");
  }

  if (body.data.target === "project") {
    const projectId = body.data.targetId;
    if (!(await db.project.findUnique({ where: { id: projectId }, select: { id: true } }))) {
      return jsonError(404, "Projet introuvable");
    }
    const existing = await db.projectGroupMember.findUnique({
      where: { projectId_groupId: { projectId, groupId } },
      select: { role: true },
    });
    if (existing?.role === "MANAGER" && body.data.role !== "MANAGER") {
      const remaining = await countActiveProjectManagers(projectId, { projectGroupId: groupId });
      if (remaining < 1) {
        return jsonError(409, "Impossible de rétrograder le dernier Chef de projet actif");
      }
    }
    await db.projectGroupMember.upsert({
      where: { projectId_groupId: { projectId, groupId } },
      create: { projectId, groupId, role: body.data.role },
      update: { role: body.data.role },
    });
  } else {
    const spaceId = body.data.targetId;
    if (!(await db.space.findUnique({ where: { id: spaceId }, select: { id: true } }))) {
      return jsonError(404, "Espace introuvable");
    }
    const existing = await db.spaceGroupMember.findUnique({
      where: { spaceId_groupId: { spaceId, groupId } },
      select: { role: true },
    });
    if (existing?.role === "MANAGER" && body.data.role !== "MANAGER") {
      const remaining = await countActiveSpaceManagers(spaceId, { spaceGroupId: groupId });
      if (remaining < 1) {
        return jsonError(409, "Impossible de rétrograder le dernier Chef de projet actif de l'espace");
      }
    }
    await db.spaceGroupMember.upsert({
      where: { spaceId_groupId: { spaceId, groupId } },
      create: { spaceId, groupId, role: body.data.role },
      update: { role: body.data.role },
    });
  }

  auditLog({
    event: "group.assignment_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "group",
    targetId: groupId,
    meta: { action: "upsert", target: body.data.target, targetId: body.data.targetId, role: body.data.role },
  });
  if (body.data.target === "project") {
    emitProjectEvent(body.data.targetId, { type: "project.members_updated", actorId: g.user.id, actorName: g.user.name });
  }
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id: groupId } = await ctx.params;
  const url = new URL(req.url);
  const target = url.searchParams.get("target");
  const targetId = url.searchParams.get("targetId");
  if ((target !== "project" && target !== "space") || !targetId) {
    return jsonError(400, "Paramètres target et targetId requis");
  }

  if (target === "project") {
    const existing = await db.projectGroupMember.findUnique({
      where: { projectId_groupId: { projectId: targetId, groupId } },
      select: { role: true },
    });
    if (existing?.role === "MANAGER") {
      const remaining = await countActiveProjectManagers(targetId, { projectGroupId: groupId });
      if (remaining < 1) {
        return jsonError(409, "Impossible de retirer le dernier Chef de projet actif");
      }
    }
    await db.projectGroupMember.deleteMany({ where: { projectId: targetId, groupId } });
  } else {
    const existing = await db.spaceGroupMember.findUnique({
      where: { spaceId_groupId: { spaceId: targetId, groupId } },
      select: { role: true },
    });
    if (existing?.role === "MANAGER") {
      const remaining = await countActiveSpaceManagers(targetId, { spaceGroupId: groupId });
      if (remaining < 1) {
        return jsonError(409, "Impossible de retirer le dernier Chef de projet actif de l'espace");
      }
    }
    await db.spaceGroupMember.deleteMany({ where: { spaceId: targetId, groupId } });
  }

  auditLog({
    event: "group.assignment_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "group",
    targetId: groupId,
    meta: { action: "remove", target, targetId },
  });
  if (target === "project") {
    emitProjectEvent(targetId, { type: "project.members_updated", actorId: g.user.id, actorName: g.user.name });
  }
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
