import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { emitConnectedUsers } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(300).nullable().optional(),
});

export async function GET(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { admin: true });
  if ("error" in g) return g.error;
  const { id } = await ctx.params;
  const group = await db.group.findUnique({
    where: { id },
    include: {
      members: {
        include: { user: { select: { id: true, name: true, email: true, disabled: true } } },
        orderBy: { user: { name: "asc" } },
      },
      spaces: {
        include: { space: { select: { id: true, name: true } } },
        orderBy: { space: { name: "asc" } },
      },
      projects: {
        include: { project: { select: { id: true, name: true, space: { select: { name: true } } } } },
        orderBy: { project: { name: "asc" } },
      },
    },
  });
  if (!group) return jsonError(404, "Groupe introuvable");
  return Response.json({ group });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id } = await ctx.params;
  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const existing = await db.group.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return jsonError(404, "Groupe introuvable");

  if (body.data.name) {
    const dup = await db.group.findFirst({ where: { name: body.data.name, NOT: { id } }, select: { id: true } });
    if (dup) return jsonError(409, "Un groupe porte déjà ce nom");
  }

  const group = await db.group.update({
    where: { id },
    data: {
      ...(body.data.name !== undefined ? { name: body.data.name } : {}),
      ...(body.data.description !== undefined ? { description: body.data.description?.trim() || null } : {}),
    },
  });
  auditLog({
    event: "group.updated",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "group",
    targetId: id,
    meta: { name: group.name },
  });
  return Response.json({ ok: true, group });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id } = await ctx.params;
  const existing = await db.group.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return jsonError(404, "Groupe introuvable");
  await db.group.delete({ where: { id } });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  auditLog({
    event: "group.deleted",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "group",
    targetId: id,
  });
  return Response.json({ ok: true });
}
