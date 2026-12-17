import { z } from "zod";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";
import { formatDuration, parseDurationMinutes } from "@/lib/duration";

type Ctx = { params: Promise<{ taskId: string }> };

const Schema = z.object({
  duration: z.union([z.number(), z.string()]),
  date: z.string().optional(),
  comment: z.string().trim().max(500).nullable().optional(),
});

export async function POST(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true, action: "time.write" });
  if ("error" in g) return g.error;

  const project = await db.project.findUnique({ where: { id: g.projectId }, select: { timeEnabled: true } });
  if (!project?.timeEnabled) return jsonError(400, "Le module Suivi du temps est désactivé");

  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const minutes = parseDurationMinutes(body.data.duration);
  if (!minutes) return jsonError(400, "Durée invalide (ex. 1h30 ou 45min)");

  const rawDate = body.data.date?.trim();
  const date = rawDate
    ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? `${rawDate}T12:00:00.000Z` : rawDate)
    : new Date();
  if (Number.isNaN(date.getTime())) return jsonError(400, "Date invalide");

  const entry = await db.$transaction(async (tx) => {
    const created = await tx.timeEntry.create({
      data: {
        taskId,
        userId: g.user.id,
        minutes,
        date,
        comment: body.data.comment || null,
      },
      include: { user: { select: { id: true, name: true } } },
    });
    await tx.activity.create({
      data: {
        projectId: g.projectId,
        taskId,
        actorId: g.user.id,
        field: "temps passé",
        newValue: `${formatDuration(minutes)}${body.data.comment ? ` — ${body.data.comment}` : ""}`,
      },
    });
    return created;
  });

  emitProjectEvent(g.projectId, {
    type: "time.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true, entry });
}
