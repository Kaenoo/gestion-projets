import { z } from "zod";
import { withGuard, jsonError } from "@/lib/api-guard";
import { db } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

const MAX_FILTERS = 30;

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id });
  if ("error" in g) return g.error;
  const filters = await db.savedFilter.findMany({
    where: { userId: g.user.id, projectId: id },
    orderBy: { id: "asc" },
  });
  return Response.json({ filters });
}

const CreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  query: z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= 16_384, "Filtre trop volumineux"),
});

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "task.update" });
  if ("error" in g) return g.error;
  const body = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const count = await db.savedFilter.count({ where: { userId: g.user.id, projectId: id } });
  if (count >= MAX_FILTERS) return jsonError(409, "Trop de filtres sauvegardés");
  const filter = await db.savedFilter.create({
    data: { userId: g.user.id, projectId: id, name: body.data.name, query: body.data.query as never },
  });
  return Response.json({ ok: true, filter });
}
