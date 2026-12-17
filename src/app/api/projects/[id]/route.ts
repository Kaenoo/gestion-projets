import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { emitConnectedUsers, emitProjectEvent, emitUserEvent } from "@/lib/events";
import { sameOrigin } from "@/lib/origin";
import { isProjectCollaborator } from "@/lib/project-users";
import { byRank, hasDuplicateRanks, rankForNeighbors, rebalanceRanks } from "@/lib/rank";
import { attachmentKeysForTasks, removeAttachmentFiles } from "@/lib/task-deletion";
import { archiveCutoff, isTerminal, nextCompletedAt, shouldAutoArchive, stackPlacement } from "@/lib/archive";
import { notifyUsers } from "@/lib/notifications";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { withGuard } from "@/lib/api-guard";

type Ctx = { params: Promise<{ id: string }> };
const fail = (status: number, error = "Requête refusée") => Response.json({ error }, { status });

async function guard(ctx: Ctx, min: "VIEWER" | "MEMBER") {
  const { id } = await ctx.params;
  const user = await currentUser();
  if (!user) return null;
  if (!(await can(user, id, min))) return null;
  return { id, user };
}

function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "P2002";
}

function isSerializationFailure(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "P2034";
}

async function rebalanceColumn(statusId: string) {
  await db.$transaction(async (tx) => {
    const list = (await tx.task.findMany({ where: { statusId }, select: { id: true, rank: true } })).sort(byRank);
    for (const u of rebalanceRanks(list)) {
      await tx.task.update({ where: { id: u.id }, data: { rank: u.rank } });
    }
  });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.delete" });
  if ("error" in g) return g.error;
  const project = await db.project.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!project) return fail(404, "Projet introuvable");
  const tasks = await db.task.findMany({ where: { projectId: id }, select: { id: true } });
  const keys = await attachmentKeysForTasks(db, tasks.map((t) => t.id));
  await db.project.delete({ where: { id } });
  await removeAttachmentFiles(keys);
  auditLog({
    event: "project.deleted",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "project",
    targetId: id,
    meta: { projectName: project.name, deletedTaskCount: tasks.length },
  });
  emitProjectEvent(id, { type: "project.deleted", actorId: g.user.id, actorName: g.user.name });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  emitConnectedUsers({ type: "my_tasks.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true });
}

async function autoArchiveProject(projectId: string, now = new Date()): Promise<number> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { autoArchiveDays: true },
  });
  const cutoff = archiveCutoff(now, project?.autoArchiveDays ?? null);
  if (!cutoff) return 0;
  const candidates = await db.task.findMany({
    where: { projectId, isTemplate: false, archivedAt: null, completedAt: { lt: cutoff } },
    select: { id: true, completedAt: true, archivedAt: true },
  });
  const eligible = candidates.filter((t) => shouldAutoArchive(t, cutoff));
  if (!eligible.length) return 0;
  await db.task.updateMany({
    where: { id: { in: eligible.map((t) => t.id) } },
    data: { archivedAt: now },
  });
  return eligible.length;
}

export async function GET(req: Request, ctx: Ctx) {
  const g = await guard(ctx, "VIEWER");
  if (!g) return fail(403);
  const includeArchived = new URL(req.url).searchParams.get("archived") === "1";
  const archivedCount = await autoArchiveProject(g.id);
  const [statuses, tasks, project] = await Promise.all([
    db.status.findMany({ where: { projectId: g.id }, orderBy: { position: "asc" } }),
    db.task.findMany({
      where: { projectId: g.id, isTemplate: false, ...(includeArchived ? {} : { archivedAt: null }) },
      select: {
        id: true, number: true, title: true, statusId: true, rank: true,
        completedAt: true, archivedAt: true, priority: true, startDate: true,
        dueDate: true, epicId: true, milestoneId: true, ownerId: true,
        assignees: { select: { userId: true } },
        tags: { select: { id: true, name: true, color: true } },
        epic: { select: { id: true, title: true } },
        milestone: { select: { id: true, title: true, dueDate: true, status: true, color: true } },
      },
    }),
    db.project.findUnique({
      where: { id: g.id },
      select: { epicsEnabled: true, milestonesEnabled: true, depsEnabled: true, timeEnabled: true, fieldsEnabled: true, isTemplate: true },
    }),
  ]);
  if (archivedCount) emitProjectEvent(g.id, { type: "task.bulk_archived" });
  return Response.json({
    statuses,
    tasks: tasks.sort(byRank),
    project: {
      epicsEnabled: project?.epicsEnabled ?? false,
      milestonesEnabled: project?.milestonesEnabled ?? false,
      depsEnabled: project?.depsEnabled ?? false,
      timeEnabled: project?.timeEnabled ?? false,
      fieldsEnabled: project?.fieldsEnabled ?? false,
      isTemplate: project?.isTemplate ?? false,
    },
  });
}

export async function POST(req: Request, ctx: Ctx) {
  if (!sameOrigin(req)) return fail(403);
  const g = await guard(ctx, "MEMBER");
  if (!g) return fail(403);
  const body = z
    .object({
      statusId: z.string().min(1),
      title: z.string().trim().min(1).max(300),
      priority: z.enum(["URGENT", "HIGH", "NORMAL", "LOW", "NONE"]).optional(),
      startDate: z.string().datetime().nullable().optional(),
      dueDate: z.string().datetime().nullable().optional(),
      parentId: z.string().min(1).nullable().optional(),
      epicId: z.string().min(1).nullable().optional(),
      milestoneId: z.string().min(1).nullable().optional(),
      ownerId: z.string().min(1).optional(),
    })
    .refine((v) => !(v.startDate && v.dueDate && new Date(v.startDate) > new Date(v.dueDate)), "Dates invalides")
    .safeParse(await req.json().catch(() => null));
  if (!body.success) return fail(400, "Données invalides");
  const { statusId, title } = body.data;

  const [status, project] = await Promise.all([
    db.status.findFirst({ where: { id: statusId, projectId: g.id }, select: { id: true } }),
    db.project.findUnique({ where: { id: g.id }, select: { epicsEnabled: true, milestonesEnabled: true } }),
  ]);
  if (!status) return fail(400, "Statut invalide");
  if (body.data.parentId && !(await db.task.findFirst({ where: { id: body.data.parentId, projectId: g.id }, select: { id: true } }))) {
    return fail(400, "Tâche parente invalide");
  }
  if (body.data.epicId && (!project?.epicsEnabled || !(await db.epic.findFirst({ where: { id: body.data.epicId, projectId: g.id }, select: { id: true } })))) {
    return fail(400, "Epic invalide");
  }
  if (body.data.milestoneId && (!project?.milestonesEnabled || !(await db.milestone.findFirst({ where: { id: body.data.milestoneId, projectId: g.id }, select: { id: true } })))) {
    return fail(400, "Jalon invalide");
  }
  if (body.data.ownerId && !(await isProjectCollaborator(g.id, body.data.ownerId))) {
    return fail(400, "Responsable invalide");
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      let createdTaskId: string | undefined;
      await db.$transaction(async (tx) => {
        const { taskSeq } = await tx.project.update({
          where: { id: g.id },
          data: { taskSeq: { increment: 1 } },
          select: { taskSeq: true },
        });
        const first = (await tx.task.findMany({ where: { statusId, isTemplate: false }, select: { rank: true } })).sort(byRank)[0];
        const data: Prisma.TaskUncheckedCreateInput = {
          projectId: g.id,
          statusId,
          title,
          number: taskSeq,
          ownerId: body.data.ownerId ?? g.user.id,
          // Stack : la tâche créée est la plus récente, donc toujours en tête.
          rank: generateKeyBetween(null, first?.rank ?? null),
        };
        if (body.data.priority) data.priority = body.data.priority;
        if (body.data.startDate !== undefined) data.startDate = body.data.startDate ? new Date(body.data.startDate) : null;
        if (body.data.dueDate !== undefined) data.dueDate = body.data.dueDate ? new Date(body.data.dueDate) : null;
        if (body.data.parentId) data.parentId = body.data.parentId;
        if (body.data.epicId) data.epicId = body.data.epicId;
        if (body.data.milestoneId) data.milestoneId = body.data.milestoneId;
        const task = await tx.task.create({ data, select: { id: true } });
        createdTaskId = task.id;
        await tx.activity.create({
          data: { projectId: g.id, taskId: task.id, actorId: g.user.id, field: "création", newValue: title },
        });
      });
      emitProjectEvent(g.id, {
        type: "task.created",
        taskId: createdTaskId,
        actorId: g.user.id,
        actorName: g.user.name,
      });
      emitUserEvent([g.user.id, ...(body.data.ownerId ? [body.data.ownerId] : [])], {
        type: "my_tasks.updated",
        projectId: g.id,
        taskId: createdTaskId,
        actorId: g.user.id,
        actorName: g.user.name,
      });
      return Response.json({ ok: true });
    } catch (e) {
      if ((isSerializationFailure(e) || isUniqueViolation(e)) && attempt < 2) continue;
      throw e;
    }
  }
  return fail(409, "Conflit, réessayez");
}

const MoveSchema = z.object({
  taskId: z.string().min(1),
  statusId: z.string().min(1),
  beforeId: z.string().min(1).nullable().optional(),
  afterId: z.string().min(1).nullable().optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  if (!sameOrigin(req)) return fail(403);
  const g = await guard(ctx, "MEMBER");
  if (!g) return fail(403);
  const body = MoveSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return fail(400, "Données invalides");
  const { taskId, statusId } = body.data;
  const beforeId = body.data.beforeId ?? null;
  const afterId = body.data.afterId ?? null;
  if (beforeId && afterId && beforeId === afterId) return fail(400, "Données invalides");

  const [task, status, allStatuses] = await Promise.all([
    db.task.findFirst({
      where: { id: taskId, projectId: g.id },
      select: {
        id: true,
        number: true,
        title: true,
        ownerId: true,
        statusId: true,
        completedAt: true,
        project: { select: { name: true } },
        assignees: { select: { userId: true } },
      },
    }),
    db.status.findFirst({ where: { id: statusId, projectId: g.id }, select: { id: true, name: true, category: true } }),
    db.status.findMany({ where: { projectId: g.id }, select: { id: true, category: true } }),
  ]);
  if (!task || !status) return fail(400, "Données invalides");
  const now = new Date();
  const completedAt = nextCompletedAt(
    task.statusId, statusId,
    new Map(allStatuses.map((s) => [s.id, s.category])),
    task.completedAt, now,
  );
  const terminal = isTerminal(status.category);
  // Un déplacement explicite dans une colonne active est autorisé ; une colonne
  // terminale reste en stack pur, même si le client envoie des voisins.
  const stack = stackPlacement(task.statusId, statusId, status.category, !!(beforeId || afterId));
  const effectiveBefore = stack ? null : beforeId;
  // En stack, le client envoie la première carte comme `afterId` : insertion avant elle.
  const effectiveAfter = afterId;
  if (!stack && terminal && (beforeId || afterId)) return fail(400, "Réordonnement interdit dans cette colonne");

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await db.$transaction(
        async (tx) => {
          const column = (
            await tx.task.findMany({ where: { statusId, isTemplate: false }, select: { id: true, rank: true } })
          ).sort(byRank);

          // Sanity: neighbor ids must belong to the target column (or be null).
          const ids = new Set(column.map((t) => t.id));
          if (effectiveBefore && (!ids.has(effectiveBefore) || effectiveBefore === taskId)) throw new Error("INVALID_NEIGHBOR");
          if (effectiveAfter && (!ids.has(effectiveAfter) || effectiveAfter === taskId)) throw new Error("INVALID_NEIGHBOR");

          const without = column.filter((t) => t.id !== taskId);
          if (hasDuplicateRanks(without)) {
            const updates = rebalanceRanks(without);
            for (const u of updates) await tx.task.update({ where: { id: u.id }, data: { rank: u.rank } });
            // refresh local ranks after rebalance
            const refreshed = updates.map((u) => ({ id: u.id, rank: u.rank }));
            const rank = rankForNeighbors(refreshed, effectiveBefore, effectiveAfter);
            await tx.task.update({ where: { id: taskId }, data: { statusId, rank, completedAt } });
          } else {
            const rank = rankForNeighbors(without, effectiveBefore, effectiveAfter);
            await tx.task.update({ where: { id: taskId }, data: { statusId, rank, completedAt } });
          }

          if (task.statusId !== statusId) {
            await tx.activity.create({
              data: { projectId: g.id, taskId, actorId: g.user.id, field: "statut", oldValue: task.statusId, newValue: statusId },
            });
            await tx.activity.create({
              data: { projectId: g.id, taskId, actorId: g.user.id, field: "archivage", oldValue: "active", newValue: completedAt ? "terminée" : "active" },
            });
          }
        },
        { isolationLevel: "Serializable" },
      );
      emitProjectEvent(g.id, {
        type: "task.moved",
        taskId,
        actorId: g.user.id,
        actorName: g.user.name,
      });
      emitUserEvent([task.ownerId, ...task.assignees.map((a) => a.userId)], {
        type: "my_tasks.updated",
        projectId: g.id,
        taskId,
        actorId: g.user.id,
        actorName: g.user.name,
      });
      if (task.statusId !== statusId) {
        const recipients = [task.ownerId, ...task.assignees.map((a) => a.userId)];
        await notifyUsers({
          type: "STATUS_CHANGED",
          projectId: g.id,
          taskId,
          actorId: g.user.id,
          recipientIds: recipients,
          subject: `Statut modifié : #${task.number} ${task.title}`,
          message: `${g.user.name} a déplacé #${task.number} « ${task.title} » vers « ${status.name} » (${task.project.name}).`,
        }).catch(() => {});
      }
      return Response.json({ ok: true });
    } catch (e) {
      if (e instanceof Error && e.message === "INVALID_NEIGHBOR") return fail(400, "Position invalide");
      if ((isSerializationFailure(e) || isUniqueViolation(e)) && attempt < 2) {
        // Rebalance outside the failed serialized transaction, then retry.
        await rebalanceColumn(statusId).catch(() => {});
        continue;
      }
      if (isSerializationFailure(e) || isUniqueViolation(e)) return fail(409, "Conflit, réessayez");
      throw e;
    }
  }
  return fail(409, "Conflit, réessayez");
}
