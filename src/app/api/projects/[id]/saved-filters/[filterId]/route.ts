import { withGuard, jsonError } from "@/lib/api-guard";
import { db } from "@/lib/db";

type Ctx = { params: Promise<{ id: string; filterId: string }> };

export async function DELETE(req: Request, ctx: Ctx) {
  const { id, filterId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "task.update" });
  if ("error" in g) return g.error;
  const result = await db.savedFilter.deleteMany({ where: { id: filterId, userId: g.user.id, projectId: id } });
  if (!result.count) return jsonError(404, "Filtre introuvable");
  return Response.json({ ok: true });
}
