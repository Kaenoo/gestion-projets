import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { countActiveProjectManagers, countActiveSpaceManagers } from "@/lib/rbac";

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

  return Response.json({ ok: true });
}
