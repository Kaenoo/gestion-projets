import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const Schema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "P2002";
}

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id });
  if ("error" in g) return g.error;
  const tags = await db.tag.findMany({
    where: { projectId: id },
    select: { id: true, name: true, color: true, _count: { select: { tasks: { where: { isTemplate: false } } } } },
    orderBy: { name: "asc" },
  });
  return Response.json({ tags });
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  try {
    const tag = await db.tag.create({
      data: { projectId: id, name: body.data.name, color: body.data.color },
      select: { id: true, name: true, color: true },
    });
    emitProjectEvent(id, { type: "tag.updated", actorId: g.user.id, actorName: g.user.name });
    return Response.json({ ok: true, tag });
  } catch (e) {
    if (isUniqueViolation(e)) return jsonError(409, "Étiquette déjà existante");
    throw e;
  }
}
