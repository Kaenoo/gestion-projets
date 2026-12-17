import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { byRank } from "@/lib/rank";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ taskId: string }> };

const Schema = z.object({ label: z.string().trim().min(1).max(200) });

export async function POST(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const last = (await db.checklistItem.findMany({ where: { taskId }, select: { rank: true } })).sort(byRank).at(-1);
  const item = await db.checklistItem.create({
    data: { taskId, label: body.data.label, rank: generateKeyBetween(last?.rank ?? null, null) },
    select: { id: true },
  });
  await db.activity.create({
    data: { projectId: g.projectId, taskId, actorId: g.user.id, field: "checklist", newValue: body.data.label },
  });
  emitProjectEvent(g.projectId, {
    type: "checklist.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true, id: item.id });
}
