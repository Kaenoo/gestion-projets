import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

const CreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional().nullable(),
});

export async function GET(req: Request) {
  const g = await withGuard(req, { admin: true });
  if ("error" in g) return g.error;
  const groups = await db.group.findMany({
    orderBy: { name: "asc" },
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
  return Response.json({ groups });
}

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const body = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const existing = await db.group.findUnique({ where: { name: body.data.name }, select: { id: true } });
  if (existing) return jsonError(409, "Un groupe porte déjà ce nom");

  const group = await db.group.create({
    data: {
      name: body.data.name,
      description: body.data.description?.trim() || null,
    },
  });
  auditLog({
    event: "group.created",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "group",
    targetId: group.id,
    meta: { name: group.name },
  });
  return Response.json({ ok: true, id: group.id, group });
}
