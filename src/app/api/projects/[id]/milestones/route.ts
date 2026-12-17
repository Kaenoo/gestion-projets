import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";
import { computeMilestoneProgress } from "@/lib/project-overview";

type Ctx = { params: Promise<{ id: string }> };

function parseDueDate(raw: string): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00.000Z`)
    : new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

const CreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).nullable().optional(),
  dueDate: z.string().min(1),
  status: z.enum(["OPEN", "REACHED"]).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
});

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id, action: "project.read" });
  if ("error" in g) return g.error;

  const project = await db.project.findUnique({
    where: { id },
    select: { milestonesEnabled: true },
  });
  if (!project) return jsonError(404, "Projet introuvable");
  if (!project.milestonesEnabled) {
    return Response.json({ milestones: [] });
  }

  const rows = await db.milestone.findMany({
    where: { projectId: id },
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    include: {
      tasks: {
        where: { isTemplate: false, archivedAt: null },
        select: {
          isTemplate: true,
          archivedAt: true,
          status: { select: { category: true } },
        },
      },
    },
  });

  const milestones = rows.map((m) => {
    const progress = computeMilestoneProgress(m.tasks);
    return {
      id: m.id,
      projectId: m.projectId,
      title: m.title,
      description: m.description,
      dueDate: m.dueDate.toISOString(),
      status: m.status,
      color: m.color,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
      totalTasks: progress.totalTasks,
      completedTasks: progress.completedTasks,
      percent: progress.percent,
    };
  });

  return Response.json({ milestones });
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "task.create" });
  if ("error" in g) return g.error;

  const project = await db.project.findUnique({
    where: { id },
    select: { milestonesEnabled: true },
  });
  if (!project) return jsonError(404, "Projet introuvable");
  if (!project.milestonesEnabled) return jsonError(400, "Le module Jalons est désactivé");

  const body = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const dueDate = parseDueDate(body.data.dueDate);
  if (!dueDate) return jsonError(400, "Date d'échéance invalide");

  const milestone = await db.$transaction(async (tx) => {
    const created = await tx.milestone.create({
      data: {
        projectId: id,
        title: body.data.title,
        description: body.data.description || null,
        dueDate,
        status: body.data.status ?? "OPEN",
        color: body.data.color ?? "#6366f1",
      },
    });
    await tx.activity.create({
      data: {
        projectId: id,
        taskId: null,
        actorId: g.user.id,
        field: "jalon_cree",
        newValue: created.title,
      },
    });
    return created;
  });

  emitProjectEvent(id, { type: "milestone.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({
    ok: true,
    milestone: {
      ...milestone,
      dueDate: milestone.dueDate.toISOString(),
      createdAt: milestone.createdAt.toISOString(),
      updatedAt: milestone.updatedAt.toISOString(),
      totalTasks: 0,
      completedTasks: 0,
      percent: 0,
    },
  });
}
