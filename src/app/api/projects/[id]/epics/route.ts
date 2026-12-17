import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

const Schema = z.object({ title: z.string().trim().min(1).max(200) });

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id });
  if ("error" in g) return g.error;
  const project = await db.project.findUnique({ where: { id }, select: { epicsEnabled: true } });
  const epicsRaw = project?.epicsEnabled
    ? await db.epic.findMany({
        where: { projectId: id },
        select: {
          id: true,
          title: true,
          _count: { select: { tasks: { where: { isTemplate: false, archivedAt: null } } } },
          tasks: {
            where: { isTemplate: false, archivedAt: null, status: { category: "COMPLETED" } },
            select: { id: true },
          },
        },
        orderBy: { title: "asc" },
      })
    : [];
  const epics = epicsRaw.map((e) => ({
    id: e.id,
    title: e.title,
    _count: e._count,
    completedCount: e.tasks.length,
  }));
  return Response.json({ epics });
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const project = await db.project.findUnique({ where: { id }, select: { epicsEnabled: true } });
  if (!project?.epicsEnabled) return jsonError(400, "Module Epics désactivé");
  const epic = await db.epic.create({
    data: { projectId: id, title: body.data.title },
    select: { id: true, title: true },
  });
  emitProjectEvent(id, { type: "epic.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, epic });
}
