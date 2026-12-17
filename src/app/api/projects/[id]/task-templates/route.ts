import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";
import { MAX_DURATION_MINUTES } from "@/lib/duration";
import { normalizeMarkdown } from "@/lib/markdown";
import { normalizeTemplateTitle, saveTaskAsTemplate } from "@/lib/templates";

type Ctx = { params: Promise<{ id: string }> };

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

const FromTaskSchema = z.object({
  sourceTaskId: z.string().min(1),
  title: z.string().trim().min(1).max(300).optional(),
  overwriteTemplateId: z.string().min(1).optional(),
});

const CreateSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(200_000).optional(),
  priority: z.enum(["URGENT", "HIGH", "NORMAL", "LOW", "NONE"]).optional(),
  statusId: z.string().min(1).nullable().optional(),
  estimateMin: z.number().int().min(1).max(MAX_DURATION_MINUTES).nullable().optional(),
  tagIds: z.array(z.string().min(1)).max(30).optional(),
  checklist: z.array(z.string().trim().min(1).max(300)).max(100).optional(),
  subtasks: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
  overwriteTemplateId: z.string().min(1).optional(),
});

/** Liste les modèles de tâches autonomes (`isTemplate: true`, racines) d'un projet. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id });
  if ("error" in g) return g.error;

  const templates = await db.task.findMany({
    where: { projectId: id, isTemplate: true, parentId: null, archivedAt: null },
    orderBy: { number: "asc" },
    select: TEMPLATE_SELECT,
  });
  return Response.json({ templates });
}

/** Crée un modèle de tâche (soit de zéro, soit par copie détachée d'une tâche existante). */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;

  const raw = await req.json().catch(() => null);
  if (!raw || typeof raw !== "object") return jsonError(400, "Données invalides");

  const existingTemplates = await db.task.findMany({
    where: { projectId: id, isTemplate: true, parentId: null, archivedAt: null },
    select: { id: true, title: true },
  });

  const findDuplicate = (title: string, excludeId?: string) => {
    const normalized = normalizeTemplateTitle(title);
    return existingTemplates.find(
      (t) => t.id !== excludeId && normalizeTemplateTitle(t.title) === normalized,
    );
  };

  // Mode 1 : enregistrer une tâche existante comme modèle (copie détachée ou mise à jour d'un modèle existant).
  if ("sourceTaskId" in raw) {
    const body = FromTaskSchema.safeParse(raw);
    if (!body.success) return jsonError(400, "Données invalides");

    const src = await db.task.findFirst({
      where: { id: body.data.sourceTaskId, projectId: id },
      select: { id: true, title: true },
    });
    if (!src) return jsonError(404, "Tâche source introuvable");

    const targetTitle = body.data.title?.trim() || src.title;
    if (body.data.overwriteTemplateId && !existingTemplates.some((t) => t.id === body.data.overwriteTemplateId)) {
      return jsonError(404, "Modèle à remplacer introuvable");
    }
    const duplicate = findDuplicate(targetTitle, body.data.overwriteTemplateId);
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

    try {
      const saved = await db.$transaction((tx) =>
        saveTaskAsTemplate(tx, {
          sourceTaskId: body.data.sourceTaskId,
          projectId: id,
          actorId: g.user.id,
          title: targetTitle,
          overwriteTemplateId: body.data.overwriteTemplateId,
        }),
      );
      const template = await db.task.findUnique({ where: { id: saved.id }, select: TEMPLATE_SELECT });
      emitProjectEvent(id, { type: "template.updated", actorId: g.user.id, actorName: g.user.name });
      return Response.json({ ok: true, updated: Boolean(body.data.overwriteTemplateId), template });
    } catch (e) {
      if (e instanceof Error && e.message === "TASK_NOT_FOUND") return jsonError(404, "Tâche source introuvable");
      if (e instanceof Error && e.message === "TEMPLATE_NOT_FOUND") return jsonError(404, "Modèle à remplacer introuvable");
      throw e;
    }
  }

  // Mode 2 : création d'un modèle de zéro (ou remplacement explicite).
  const body = CreateSchema.safeParse(raw);
  if (!body.success) return jsonError(400, "Données invalides");

  if (body.data.overwriteTemplateId && !existingTemplates.some((t) => t.id === body.data.overwriteTemplateId)) {
    return jsonError(404, "Modèle à remplacer introuvable");
  }
  const duplicate = findDuplicate(body.data.title, body.data.overwriteTemplateId);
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

  const [project, statuses] = await Promise.all([
    db.project.findUnique({ where: { id }, select: { timeEnabled: true } }),
    db.status.findMany({ where: { projectId: id }, orderBy: { position: "asc" }, select: { id: true, category: true } }),
  ]);
  if (!project || !statuses.length) return jsonError(404, "Projet introuvable");

  if (body.data.estimateMin !== undefined && body.data.estimateMin !== null && !project.timeEnabled) {
    return jsonError(400, "Le module Suivi du temps n'est pas activé pour ce projet");
  }

  const defaultStatus = statuses.find((s) => s.category !== "COMPLETED" && s.category !== "CANCELED") ?? statuses[0]!;
  const statusId = body.data.statusId ? statuses.find((s) => s.id === body.data.statusId)?.id : defaultStatus.id;
  if (!statusId) return jsonError(400, "Statut invalide");

  const tagIds = body.data.tagIds ? [...new Set(body.data.tagIds)] : [];
  if (tagIds.length) {
    const validTags = await db.tag.count({ where: { projectId: id, id: { in: tagIds } } });
    if (validTags !== tagIds.length) return jsonError(400, "Étiquette invalide");
  }

  const savedId = await db.$transaction(async (tx) => {
    let targetId: string;
    if (body.data.overwriteTemplateId) {
      await tx.task.update({
        where: { id: body.data.overwriteTemplateId },
        data: {
          statusId,
          ownerId: g.user.id,
          title: body.data.title,
          description: body.data.description ? normalizeMarkdown(body.data.description) : "",
          priority: body.data.priority ?? "NONE",
          estimateMin: body.data.estimateMin ?? null,
          tags: { set: tagIds.map((tid) => ({ id: tid })) },
        },
      });
      await tx.checklistItem.deleteMany({ where: { taskId: body.data.overwriteTemplateId } });
      await tx.task.deleteMany({ where: { parentId: body.data.overwriteTemplateId, projectId: id, isTemplate: true } });
      targetId = body.data.overwriteTemplateId;
    } else {
      const { taskSeq } = await tx.project.update({
        where: { id },
        data: { taskSeq: { increment: 1 } },
        select: { taskSeq: true },
      });
      const created = await tx.task.create({
        data: {
          projectId: id,
          number: taskSeq,
          statusId,
          ownerId: g.user.id,
          title: body.data.title,
          description: body.data.description ? normalizeMarkdown(body.data.description) : "",
          priority: body.data.priority ?? "NONE",
          rank: generateKeyBetween(null, null),
          estimateMin: body.data.estimateMin ?? null,
          isTemplate: true,
          tags: tagIds.length ? { connect: tagIds.map((tid) => ({ id: tid })) } : undefined,
        },
        select: { id: true },
      });
      targetId = created.id;
    }

    if (body.data.checklist?.length) {
      let prevRank: string | null = null;
      const items = body.data.checklist.map((label) => {
        const rank = generateKeyBetween(prevRank, null);
        prevRank = rank;
        return { taskId: targetId, label, done: false, rank };
      });
      await tx.checklistItem.createMany({ data: items });
    }

    if (body.data.subtasks?.length) {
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
            statusId,
            parentId: targetId,
            ownerId: g.user.id,
            title: subTitle,
            priority: "NONE",
            rank,
            isTemplate: true,
          },
        });
      }
    }

    return targetId;
  });

  const template = await db.task.findUnique({ where: { id: savedId }, select: TEMPLATE_SELECT });
  emitProjectEvent(id, { type: "template.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, updated: Boolean(body.data.overwriteTemplateId), template });
}
