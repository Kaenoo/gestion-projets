import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";
import { MAX_DURATION_MINUTES } from "@/lib/duration";
import { normalizeMarkdown } from "@/lib/markdown";
import { normalizeTemplateTitle } from "@/lib/templates";

type Ctx = { params: Promise<{ id: string; templateId: string }> };

const TEMPLATE_SELECT = {
  id: true,
  number: true,
  title: true,
  description: true,
  priority: true,
  statusId: true,
  estimateMin: true,
  status: { select: { id: true, name: true, color: true } },
  tags: { select: { id: true, name: true, color: true }, orderBy: { name: "asc" as const } },
  checklist: { select: { id: true, label: true, rank: true }, orderBy: { rank: "asc" as const } },
  subtasks: {
    where: { archivedAt: null },
    select: { id: true, title: true },
    orderBy: { number: "asc" as const },
  },
  _count: { select: { checklist: true, subtasks: true } },
};

const PatchSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(200_000).optional(),
    priority: z.enum(["URGENT", "HIGH", "NORMAL", "LOW", "NONE"]).optional(),
    statusId: z.string().min(1).optional(),
    estimateMin: z.number().int().min(1).max(MAX_DURATION_MINUTES).nullable().optional(),
    tagIds: z.array(z.string().min(1)).max(30).optional(),
    checklist: z.array(z.string().trim().min(1).max(300)).max(100).optional(),
    subtasks: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Aucun champ fourni");

export async function PATCH(req: Request, ctx: Ctx) {
  const { id, templateId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;

  const [project, existing] = await Promise.all([
    db.project.findUnique({ where: { id }, select: { timeEnabled: true } }),
    db.task.findFirst({
      where: { id: templateId, projectId: id, isTemplate: true, parentId: null },
      select: { id: true, statusId: true },
    }),
  ]);
  if (!project) return jsonError(404, "Projet introuvable");
  if (!existing) return jsonError(404, "Modèle introuvable");

  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  if (body.data.title !== undefined) {
    const others = await db.task.findMany({
      where: { projectId: id, isTemplate: true, parentId: null, archivedAt: null, id: { not: templateId } },
      select: { id: true, title: true },
    });
    const normalized = normalizeTemplateTitle(body.data.title);
    const duplicate = others.find((t) => normalizeTemplateTitle(t.title) === normalized);
    if (duplicate) {
      return Response.json(
        {
          error: `Un modèle nommé « ${duplicate.title} » existe déjà dans ce projet.`,
          existingTemplateId: duplicate.id,
          existingTemplateTitle: duplicate.title,
        },
        { status: 409 },
      );
    }
  }

  if (body.data.estimateMin !== undefined && body.data.estimateMin !== null && !project.timeEnabled) {
    return jsonError(400, "Le module Suivi du temps n'est pas activé pour ce projet");
  }

  let nextStatusId = existing.statusId;
  if (body.data.statusId) {
    const valid = await db.status.findFirst({ where: { id: body.data.statusId, projectId: id }, select: { id: true } });
    if (!valid) return jsonError(400, "Statut invalide");
    nextStatusId = valid.id;
  }

  const tagIds = body.data.tagIds ? [...new Set(body.data.tagIds)] : undefined;
  if (tagIds && tagIds.length) {
    const validTags = await db.tag.count({ where: { projectId: id, id: { in: tagIds } } });
    if (validTags !== tagIds.length) return jsonError(400, "Étiquette invalide");
  }

  await db.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: templateId },
      data: {
        ...(body.data.title !== undefined ? { title: body.data.title } : {}),
        ...(body.data.description !== undefined ? { description: normalizeMarkdown(body.data.description) } : {}),
        ...(body.data.priority !== undefined ? { priority: body.data.priority } : {}),
        ...(body.data.statusId !== undefined ? { statusId: nextStatusId } : {}),
        ...(body.data.estimateMin !== undefined ? { estimateMin: body.data.estimateMin } : {}),
        ...(tagIds !== undefined ? { tags: { set: tagIds.map((tid) => ({ id: tid })) } } : {}),
      },
    });

    if (body.data.checklist !== undefined) {
      await tx.checklistItem.deleteMany({ where: { taskId: templateId } });
      if (body.data.checklist.length) {
        let prevRank: string | null = null;
        const items = body.data.checklist.map((label) => {
          const rank = generateKeyBetween(prevRank, null);
          prevRank = rank;
          return { taskId: templateId, label, done: false, rank };
        });
        await tx.checklistItem.createMany({ data: items });
      }
    }

    if (body.data.subtasks !== undefined) {
      await tx.task.deleteMany({ where: { parentId: templateId, projectId: id, isTemplate: true } });
      let prevSubRank: string | null = null;
      for (const subTitle of body.data.subtasks) {
        const nextSeq = await tx.project.update({
          where: { id },
          data: { taskSeq: { increment: 1 } },
          select: { taskSeq: true },
        });
        const rank = generateKeyBetween(prevSubRank, null);
        prevSubRank = rank;
        await tx.task.create({
          data: {
            projectId: id,
            number: nextSeq.taskSeq,
            statusId: nextStatusId,
            parentId: templateId,
            ownerId: g.user.id,
            title: subTitle,
            priority: "NONE",
            rank,
            isTemplate: true,
          },
        });
      }
    }
  });

  const template = await db.task.findUnique({ where: { id: templateId }, select: TEMPLATE_SELECT });
  emitProjectEvent(id, { type: "template.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, template });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id, templateId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;

  const existing = await db.task.findFirst({
    where: { id: templateId, projectId: id, isTemplate: true, parentId: null },
    select: { id: true },
  });
  if (!existing) return jsonError(404, "Modèle introuvable");

  await db.$transaction(async (tx) => {
    await tx.task.deleteMany({ where: { parentId: templateId, projectId: id, isTemplate: true } });
    await tx.task.delete({ where: { id: templateId } });
  });

  emitProjectEvent(id, { type: "template.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}
