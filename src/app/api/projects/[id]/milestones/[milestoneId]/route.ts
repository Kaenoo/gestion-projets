import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string; milestoneId: string }> };

function parseDueDate(raw: string): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00.000Z`)
    : new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

const PatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    dueDate: z.string().min(1).optional(),
    status: z.enum(["OPEN", "REACHED"]).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Aucun champ fourni");

export async function PATCH(req: Request, ctx: Ctx) {
  const { id, milestoneId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "task.update" });
  if ("error" in g) return g.error;

  const [project, existing] = await Promise.all([
    db.project.findUnique({ where: { id }, select: { milestonesEnabled: true } }),
    db.milestone.findFirst({ where: { id: milestoneId, projectId: id } }),
  ]);
  if (!project) return jsonError(404, "Projet introuvable");
  if (!project.milestonesEnabled) return jsonError(400, "Le module Jalons est désactivé");
  if (!existing) return jsonError(404, "Jalon introuvable");

  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  let parsedDue: Date | undefined;
  if (body.data.dueDate !== undefined) {
    const d = parseDueDate(body.data.dueDate);
    if (!d) return jsonError(400, "Date d'échéance invalide");
    parsedDue = d;
  }

  const updated = await db.$transaction(async (tx) => {
    const next = await tx.milestone.update({
      where: { id: milestoneId },
      data: {
        ...(body.data.title !== undefined ? { title: body.data.title } : {}),
        ...(body.data.description !== undefined ? { description: body.data.description || null } : {}),
        ...(parsedDue !== undefined ? { dueDate: parsedDue } : {}),
        ...(body.data.status !== undefined ? { status: body.data.status } : {}),
        ...(body.data.color !== undefined ? { color: body.data.color } : {}),
      },
    });

    if (body.data.status !== undefined && body.data.status !== existing.status) {
      await tx.activity.create({
        data: {
          projectId: id,
          taskId: null,
          actorId: g.user.id,
          field: "jalon_statut",
          oldValue: next.title,
          newValue: next.status,
        },
      });
    } else {
      await tx.activity.create({
        data: {
          projectId: id,
          taskId: null,
          actorId: g.user.id,
          field: "jalon_modifie",
          oldValue: existing.title,
          newValue: next.title,
        },
      });
    }

    return next;
  });

  emitProjectEvent(id, { type: "milestone.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({
    ok: true,
    milestone: {
      ...updated,
      dueDate: updated.dueDate.toISOString(),
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    },
  });
}

/** La suppression détache automatiquement les tâches rattachées (onDelete: SetNull), sans jamais les supprimer. */
export async function DELETE(req: Request, ctx: Ctx) {
  const { id, milestoneId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "task.delete" });
  if ("error" in g) return g.error;

  const existing = await db.milestone.findFirst({ where: { id: milestoneId, projectId: id } });
  if (!existing) return jsonError(404, "Jalon introuvable");

  await db.$transaction(async (tx) => {
    await tx.milestone.delete({ where: { id: milestoneId } });
    await tx.activity.create({
      data: {
        projectId: id,
        taskId: null,
        actorId: g.user.id,
        field: "jalon_supprime",
        oldValue: existing.title,
      },
    });
  });

  emitProjectEvent(id, { type: "milestone.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
