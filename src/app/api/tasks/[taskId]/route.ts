import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent, emitUserEvent } from "@/lib/events";
import { diffTaskChanges } from "@/lib/task-fields";
import { recordTaskActivity } from "@/lib/activity";
import { normalizeMarkdown } from "@/lib/markdown";
import { nextCompletedAt, stackPlacement } from "@/lib/archive";
import { byRank, rankForNeighbors } from "@/lib/rank";
import { isProjectCollaborator } from "@/lib/project-users";
import { loadTaskDetail } from "@/lib/task-detail";
import { attachmentKeysForTasks, removeAttachmentFiles } from "@/lib/task-deletion";
import { notifyUsers } from "@/lib/notifications";
import { MAX_DURATION_MINUTES } from "@/lib/duration";
import { userCan } from "@/lib/permissions";

type Ctx = { params: Promise<{ taskId: string }> };

const PatchSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().max(200_000).optional(),
  priority: z.enum(["URGENT", "HIGH", "NORMAL", "LOW", "NONE"]).optional(),
  startDate: z.string().datetime().nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
  ownerId: z.string().min(1).optional(),
  parentId: z.string().min(1).nullable().optional(),
  epicId: z.string().min(1).nullable().optional(),
  milestoneId: z.string().min(1).nullable().optional(),
  statusId: z.string().min(1).optional(),
  estimateMin: z.number().int().min(1).max(MAX_DURATION_MINUTES).nullable().optional(),
  isTemplate: z.boolean().optional(),
  assigneeIds: z.array(z.string().min(1)).max(50).optional(),
}).refine((v) => Object.keys(v).length > 0, "Aucun champ fourni");

export async function GET(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId);
  if ("error" in g) return g.error;
  const [task, canDelete] = await Promise.all([
    loadTaskDetail(taskId),
    userCan(g.user, g.projectId, "task.delete"),
  ]);
  if (!task) return jsonError(404, "Tâche introuvable");
  return Response.json({ task, currentUserId: g.user.id, canDelete });
}

async function hasParentCycle(tx: Prisma.TransactionClient, projectId: string, taskId: string, parentId: string) {
  const seen = new Set<string>();
  let current: string | null = parentId;
  while (current) {
    if (current === taskId || seen.has(current)) return true;
    seen.add(current);
    const parent: { parentId: string | null; projectId: string } | null = await tx.task.findUnique({ where: { id: current }, select: { parentId: true, projectId: true } });
    if (!parent || parent.projectId !== projectId) throw new Error("INVALID_PARENT");
    current = parent.parentId;
  }
  return false;
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true });
  if ("error" in g) return g.error;

  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  if (body.data.isTemplate !== undefined && !(await userCan(g.user, g.projectId, "project.settings"))) {
    return jsonError(403, "Accès refusé");
  }

  const task = await db.task.findUnique({
    where: { id: taskId },
    include: {
      project: { select: { name: true, epicsEnabled: true, milestonesEnabled: true, timeEnabled: true } },
      status: { select: { category: true, name: true } },
      assignees: { select: { userId: true } },
    },
  });
  if (!task) return jsonError(404, "Tâche introuvable");

  const patch = { ...body.data };
  // Une frappe qui ne change que la mise en forme n'est ni sauvegardée ni tracée.
  if (patch.description !== undefined) {
    const normalized = normalizeMarkdown(patch.description);
    if (normalized === normalizeMarkdown(task.description ?? "")) delete patch.description;
    else patch.description = normalized;
  }
  // Validation de l'intervalle effectif, même quand une seule borne est modifiée
  // (déplacement ou redimensionnement d'une barre Gantt).
  const effectiveStart = patch.startDate !== undefined ? patch.startDate : task.startDate?.toISOString();
  const effectiveDue = patch.dueDate !== undefined ? patch.dueDate : task.dueDate?.toISOString();
  if (effectiveStart && effectiveDue && new Date(effectiveStart) > new Date(effectiveDue)) {
    return jsonError(400, "La date de début doit précéder l'échéance");
  }
  if (patch.ownerId && !(await isProjectCollaborator(g.projectId, patch.ownerId))) {
    return jsonError(400, "Le responsable doit être un collaborateur du projet");
  }
  if (patch.epicId !== undefined && !task.project.epicsEnabled) {
    return jsonError(400, "Le module Epics n'est pas activé pour ce projet");
  }
  if (patch.milestoneId !== undefined && !task.project.milestonesEnabled) {
    return jsonError(400, "Le module Jalons n'est pas activé pour ce projet");
  }
  if (patch.estimateMin !== undefined && patch.estimateMin !== null && !task.project.timeEnabled) {
    return jsonError(400, "Le module Suivi du temps n'est pas activé pour ce projet");
  }
  if (patch.assigneeIds) {
    for (const userId of patch.assigneeIds) {
      if (!(await isProjectCollaborator(g.projectId, userId))) {
        return jsonError(400, "Un assigné n'est pas collaborateur du projet");
      }
    }
  }
  const assigneeIds = patch.assigneeIds;
  delete patch.assigneeIds;

  const before: Record<string, unknown> = {
    title: task.title,
    description: normalizeMarkdown(task.description ?? ""),
    priority: task.priority,
    startDate: task.startDate,
    dueDate: task.dueDate,
    ownerId: task.ownerId,
    parentId: task.parentId,
    epicId: task.epicId,
    milestoneId: task.milestoneId,
    statusId: task.statusId,
    completedAt: task.completedAt,
    estimateMin: task.estimateMin,
  };
  const data: Prisma.TaskUpdateInput = {};
  if (patch.title !== undefined) data.title = patch.title;
  if (patch.description !== undefined) data.description = patch.description;
  if (patch.priority !== undefined) data.priority = patch.priority;
  if (patch.startDate !== undefined) data.startDate = patch.startDate ? new Date(patch.startDate) : null;
  if (patch.dueDate !== undefined) data.dueDate = patch.dueDate ? new Date(patch.dueDate) : null;
  if (patch.estimateMin !== undefined) data.estimateMin = patch.estimateMin;
  if (patch.isTemplate !== undefined) data.isTemplate = patch.isTemplate;
  if (patch.ownerId !== undefined) data.owner = { connect: { id: patch.ownerId } };
  if (patch.parentId !== undefined) {
    data.parent = patch.parentId ? { connect: { id: patch.parentId } } : { disconnect: true };
  }
  if (patch.epicId !== undefined) {
    data.epic = patch.epicId ? { connect: { id: patch.epicId } } : { disconnect: true };
  }
  if (patch.milestoneId !== undefined) {
    data.milestone = patch.milestoneId ? { connect: { id: patch.milestoneId } } : { disconnect: true };
  }
  if (patch.statusId !== undefined) {
    data.status = { connect: { id: patch.statusId } };
    if (patch.statusId !== task.statusId) {
      const statuses = await db.status.findMany({
        where: { projectId: g.projectId },
        select: { id: true, category: true },
      });
      const categories = new Map(statuses.map((s) => [s.id, s.category]));
      if (!categories.has(patch.statusId)) {
        return jsonError(400, "Statut invalide");
      }
      data.completedAt = nextCompletedAt(
        task.statusId, patch.statusId, categories, task.completedAt, new Date(),
      );
      // Un changement de statut hors du board est un dépôt en tête (mode stack).
      if (stackPlacement(task.statusId, patch.statusId, categories.get(patch.statusId) ?? "", false)) {
        const column = (await db.task.findMany({
          where: { statusId: patch.statusId, projectId: g.projectId, isTemplate: false },
          select: { id: true, rank: true },
        })).sort(byRank);
        data.rank = rankForNeighbors(column, null, column[0]?.id ?? null);
      }
    }
  }

  const changes = diffTaskChanges(before, patch as Record<string, unknown>);
  try {
    await db.$transaction(async (tx) => {
      if (patch.parentId) {
        if (await hasParentCycle(tx, g.projectId, taskId, patch.parentId)) throw new Error("PARENT_CYCLE");
      }
      if (patch.statusId) {
        const status = await tx.status.findFirst({ where: { id: patch.statusId, projectId: g.projectId }, select: { id: true } });
        if (!status) throw new Error("INVALID_STATUS");
      }
      if (patch.epicId) {
        const epic = await tx.epic.findFirst({ where: { id: patch.epicId, projectId: g.projectId }, select: { id: true } });
        if (!epic) throw new Error("INVALID_EPIC");
      }
      if (patch.milestoneId) {
        const ms = await tx.milestone.findFirst({ where: { id: patch.milestoneId, projectId: g.projectId }, select: { id: true } });
        if (!ms) throw new Error("INVALID_MILESTONE");
      }
      await tx.task.update({ where: { id: taskId }, data });
      if (assigneeIds) {
        await tx.taskAssignee.deleteMany({ where: { taskId } });
        await tx.taskAssignee.createMany({
          data: [...new Set(assigneeIds)].map((userId) => ({ taskId, userId })),
          skipDuplicates: true,
        });
        await recordTaskActivity(tx, {
          projectId: g.projectId, taskId, actorId: g.user.id,
          field: "assignation", oldValue: Prisma.DbNull,
          newValue: assigneeIds.join(", ") || Prisma.DbNull,
        });
      }
      for (const change of changes) {
        await recordTaskActivity(tx, {
          projectId: g.projectId,
          taskId,
          actorId: g.user.id,
          field: change.label,
          oldValue: change.oldValue,
          newValue: change.newValue,
        });
      }
    }, { isolationLevel: "Serializable" });
  } catch (e) {
    if (e instanceof Error && e.message === "PARENT_CYCLE") return jsonError(400, "Cette sous-tâche créerait une boucle");
    if (e instanceof Error && e.message === "INVALID_STATUS") return jsonError(400, "Statut invalide");
    if (e instanceof Error && e.message === "INVALID_EPIC") return jsonError(400, "Epic invalide");
    if (e instanceof Error && e.message === "INVALID_MILESTONE") return jsonError(400, "Jalon invalide");
    if (e instanceof Error && e.message === "INVALID_PARENT") return jsonError(400, "Tâche parente invalide");
    throw e;
  }
  emitProjectEvent(g.projectId, {
    type: "task.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  const affectedUsers = new Set<string>([
    task.ownerId,
    ...task.assignees.map((a) => a.userId),
    ...(patch.ownerId ? [patch.ownerId] : []),
    ...(assigneeIds ?? []),
  ]);
  emitUserEvent(affectedUsers, {
    type: "my_tasks.updated",
    projectId: g.projectId,
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });

  // Notifications asynchrones : changement de statut et nouvelles assignations.
  if (patch.statusId && patch.statusId !== task.statusId) {
    const nextStatus = await db.status.findUnique({ where: { id: patch.statusId }, select: { name: true } });
    const recipients = [task.ownerId, ...task.assignees.map((a) => a.userId)];
    await notifyUsers({
      type: "STATUS_CHANGED",
      projectId: g.projectId,
      taskId,
      actorId: g.user.id,
      recipientIds: recipients,
      subject: `Statut modifié : #${task.number} ${task.title}`,
      message: `${g.user.name} a déplacé #${task.number} « ${task.title} » vers « ${nextStatus?.name ?? "un nouveau statut"} » (${task.project.name}).`,
    }).catch(() => {});
  }
  if (assigneeIds) {
    const prevSet = new Set(task.assignees.map((a) => a.userId));
    const newlyAdded = [...new Set(assigneeIds)].filter((id) => !prevSet.has(id));
    if (newlyAdded.length) {
      await notifyUsers({
        type: "ASSIGNED",
        projectId: g.projectId,
        taskId,
        actorId: g.user.id,
        recipientIds: newlyAdded,
        subject: `Tâche assignée : #${task.number} ${task.title}`,
        message: `${g.user.name} vous a assigné la tâche #${task.number} « ${task.title} » (${task.project.name}).`,
      }).catch(() => {});
    }
  }

  return Response.json({ ok: true });
}

/** Suppression définitive réservée aux chefs de projet ; les fichiers sont aussi nettoyés. */
export async function DELETE(req: Request, ctx: Ctx) {
  const { taskId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true, action: "task.delete" });
  if ("error" in g) return g.error;

  const meta = await db.task.findUnique({
    where: { id: taskId },
    select: { ownerId: true, assignees: { select: { userId: true } } },
  });
  const keys = await attachmentKeysForTasks(db, [taskId]);
  await db.task.delete({ where: { id: taskId } });
  await removeAttachmentFiles(keys);
  emitProjectEvent(g.projectId, {
    type: "task.deleted",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  if (meta) {
    emitUserEvent([meta.ownerId, ...meta.assignees.map((a) => a.userId)], {
      type: "my_tasks.updated",
      projectId: g.projectId,
      taskId,
      actorId: g.user.id,
      actorName: g.user.name,
    });
  }
  return Response.json({ ok: true });
}
