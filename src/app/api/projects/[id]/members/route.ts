import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { countActiveProjectManagers } from "@/lib/rbac";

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
  return Response.json({ ok: true });
}
