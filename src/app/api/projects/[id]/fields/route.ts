import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const CreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  type: z.enum(["TEXT", "NUMBER", "DATE", "SELECT", "BOOLEAN", "USER"]),
  options: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
});

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id });
  if ("error" in g) return g.error;

  const project = await db.project.findUnique({ where: { id }, select: { fieldsEnabled: true } });
  if (!project?.fieldsEnabled) return Response.json({ fields: [] });

  const fields = await db.customField.findMany({
    where: { projectId: id },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  });
  return Response.json({ fields });
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;

  const project = await db.project.findUnique({ where: { id }, select: { fieldsEnabled: true } });
  if (!project?.fieldsEnabled) return jsonError(400, "Le module Champs personnalisés est désactivé");

  const body = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const options = body.data.type === "SELECT" ? [...new Set(body.data.options ?? [])] : [];
  if (body.data.type === "SELECT" && options.length === 0) {
    return jsonError(400, "Ajoutez au moins une option pour une liste déroulante");
  }

  const count = await db.customField.count({ where: { projectId: id } });
  const field = await db.customField.create({
    data: {
      projectId: id,
      name: body.data.name,
      type: body.data.type,
      options,
      position: count,
    },
  });
  emitProjectEvent(id, { type: "field.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, field });
}
