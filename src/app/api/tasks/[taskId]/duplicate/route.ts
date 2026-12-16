import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { bus } from "@/lib/bus";
import { duplicateTaskDeep } from "@/lib/templates";

type Ctx = { params: Promise<{ taskId: string }> };

const Schema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  statusId: z.string().min(1).optional(),
});

export async function POST(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true, action: "task.create" });
  if ("error" in g) return g.error;

  const raw = await req.json().catch(() => ({}));
  const body = Schema.safeParse(raw ?? {});
  if (!body.success) return jsonError(400, "Données invalides");

  try {
    const created = await db.$transaction((tx) =>
      duplicateTaskDeep(tx, {
        sourceTaskId: taskId,
        actorId: g.user.id,
        targetStatusId: body.data.statusId,
        title: body.data.title,
      }),
    );
    bus.emit(g.projectId);
    return Response.json({ ok: true, id: created.id, number: created.number });
  } catch (e) {
    if (e instanceof Error && e.message === "INVALID_STATUS") return jsonError(400, "Statut invalide");
    throw e;
  }
}
