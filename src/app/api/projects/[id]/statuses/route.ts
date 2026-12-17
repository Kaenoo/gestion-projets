import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const Schema = z.object({
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  category: z.enum(["BACKLOG", "UNSTARTED", "STARTED", "COMPLETED", "CANCELED"]),
});

export async function POST(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, projectId: (await ctx.params).id, action: "project.settings" });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const { id: projectId } = await ctx.params;
  const position = await db.status.count({ where: { projectId } });
  const status = await db.status.create({ data: { projectId, ...body.data, position }, select: { id: true } });
  emitProjectEvent(projectId, { type: "status.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, id: status.id });
}
