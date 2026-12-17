import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { countActiveProjectManagers } from "@/lib/rbac";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { emitProjectEvent, emitUserEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const Schema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(["MANAGER", "MEMBER", "VIEWER"]),
});

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id, action: "project.members" });
  if ("error" in g) return g.error;
  const members = await db.projectMember.findMany({
    where: { projectId: id },
    include: { user: { select: { id: true, name: true, email: true, disabled: true } } },
    orderBy: { user: { name: "asc" } },
  });
  return Response.json({ members });
}

export async function POST(req: Request, ctx: Ctx) {
  const { id: projectId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "project.members" });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const user = await db.user.findUnique({ where: { email: body.data.email }, select: { id: true } });
  if (!user) return jsonError(404, "Utilisateur introuvable");

  const existing = await db.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: user.id } },
    select: { role: true },
  });
  if (existing?.role === "MANAGER" && body.data.role !== "MANAGER") {
    const remaining = await countActiveProjectManagers(projectId, { directUserId: user.id });
    if (remaining < 1) {
      return jsonError(409, "Impossible de rétrograder le dernier Chef de projet actif");
    }
  }

  await db.projectMember.upsert({
    where: { projectId_userId: { projectId, userId: user.id } },
    create: { projectId, userId: user.id, role: body.data.role },
    update: { role: body.data.role },
  });
  auditLog({
    event: "project.member_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "project",
    targetId: projectId,
    meta: { action: "upsert", userId: user.id, role: body.data.role },
  });
  emitProjectEvent(projectId, { type: "project.members_updated", actorId: g.user.id, actorName: g.user.name });
  emitUserEvent(user.id, { type: "sidebar.updated", projectId, actorId: g.user.id, actorName: g.user.name });
  emitUserEvent(user.id, { type: "my_tasks.updated", projectId, actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id: projectId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "project.members" });
  if ("error" in g) return g.error;
  const userId = new URL(req.url).searchParams.get("userId");
  if (!userId) return jsonError(400, "userId requis");
  if (userId === g.user.id && g.user.role !== "ADMIN") {
    return jsonError(400, "Vous ne pouvez pas retirer votre propre accès");
  }

  const existing = await db.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { role: true },
  });
  if (existing?.role === "MANAGER") {
    const remaining = await countActiveProjectManagers(projectId, { directUserId: userId });
    if (remaining < 1) {
      return jsonError(409, "Impossible de retirer le dernier Chef de projet actif");
    }
  }

  await db.projectMember.deleteMany({ where: { projectId, userId } });
  auditLog({
    event: "project.member_changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "project",
    targetId: projectId,
    meta: { action: "remove", userId },
  });
  emitProjectEvent(projectId, { type: "project.members_updated", actorId: g.user.id, actorName: g.user.name });
  emitUserEvent(userId, { type: "sidebar.updated", projectId, actorId: g.user.id, actorName: g.user.name });
  emitUserEvent(userId, { type: "my_tasks.updated", projectId, actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
