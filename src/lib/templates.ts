import { generateKeyBetween } from "fractional-indexing";
import type { Prisma } from "@prisma/client";
import { byRank } from "./rank";

/**
 * Duplication profonde transactionnelle d'un projet modèle :
 * copie modules, statuts, étiquettes, champs personnalisés, et optionnellement tâches modèles
 * (sans historique, sans commentaires, sans pièces jointes ni entrées de temps).
 */
export async function createProjectFromTemplate(
  tx: Prisma.TransactionClient,
  input: {
    templateId: string;
    name: string;
    spaceId: string;
    visibility: "PUBLIC_INTERNAL" | "PRIVATE";
    creatorId: string;
    includeTasks?: boolean;
  },
): Promise<{ id: string }> {
  const tpl = await tx.project.findUnique({
    where: { id: input.templateId },
    include: {
      statuses: { orderBy: { position: "asc" } },
      tags: { orderBy: { name: "asc" } },
      fields: { orderBy: { position: "asc" } },
      tasks: {
        where: { archivedAt: null },
        include: {
          tags: { select: { id: true } },
          checklist: { orderBy: { rank: "asc" } },
          fieldValues: true,
        },
      },
    },
  });
  if (!tpl || !tpl.isTemplate) {
    throw new Error("TEMPLATE_NOT_FOUND");
  }

  const project = await tx.project.create({
    data: {
      name: input.name,
      description: tpl.description,
      spaceId: input.spaceId,
      visibility: input.visibility,
      isTemplate: false,
      epicsEnabled: tpl.epicsEnabled,
      milestonesEnabled: tpl.milestonesEnabled,
      timeEnabled: tpl.timeEnabled,
      fieldsEnabled: tpl.fieldsEnabled,
      depsEnabled: tpl.depsEnabled,
      autoArchiveDays: tpl.autoArchiveDays,
      members: { create: { userId: input.creatorId, role: "MANAGER" } },
    },
    select: { id: true },
  });

  const statusMap = new Map<string, string>();
  for (const s of tpl.statuses) {
    const created = await tx.status.create({
      data: {
        projectId: project.id,
        name: s.name,
        color: s.color,
        category: s.category,
        position: s.position,
        description: s.description,
        wipLimit: s.wipLimit,
      },
      select: { id: true },
    });
    statusMap.set(s.id, created.id);
  }

  const tagMap = new Map<string, string>();
  for (const tag of tpl.tags) {
    const created = await tx.tag.create({
      data: { projectId: project.id, name: tag.name, color: tag.color },
      select: { id: true },
    });
    tagMap.set(tag.id, created.id);
  }

  const fieldMap = new Map<string, string>();
  for (const f of tpl.fields) {
    const created = await tx.customField.create({
      data: {
        projectId: project.id,
        name: f.name,
        type: f.type,
        options: f.options,
        position: f.position,
      },
      select: { id: true },
    });
    fieldMap.set(f.id, created.id);
  }

  if (input.includeTasks !== false && tpl.tasks.length > 0) {
    // Priorise les tâches explicitement marquées modèles s'il y en a, sinon toutes les tâches actives du modèle.
    const hasMarked = tpl.tasks.some((t) => t.isTemplate);
    const sourceTasks = (hasMarked ? tpl.tasks.filter((t) => t.isTemplate) : tpl.tasks).sort(byRank);

    // Crée d'abord les tâches racines puis les sous-tâches pour préserver la hiérarchie parent/enfant.
    const roots = sourceTasks.filter((t) => !t.parentId || !sourceTasks.some((p) => p.id === t.parentId));
    const children = sourceTasks.filter((t) => t.parentId && sourceTasks.some((p) => p.id === t.parentId));
    const ordered = [...roots, ...children];
    const taskMap = new Map<string, string>();
    let seq = 0;

    for (const src of ordered) {
      const targetStatusId = statusMap.get(src.statusId);
      if (!targetStatusId) continue;
      seq += 1;
      const mappedTags = src.tags
        .map((tg) => tagMap.get(tg.id))
        .filter((id): id is string => Boolean(id));
      const created = await tx.task.create({
        data: {
          projectId: project.id,
          number: seq,
          statusId: targetStatusId,
          parentId: src.parentId ? (taskMap.get(src.parentId) ?? null) : null,
          ownerId: input.creatorId,
          title: src.title,
          description: src.description,
          priority: src.priority,
          rank: src.rank,
          estimateMin: src.estimateMin,
          isTemplate: false,
          tags: mappedTags.length ? { connect: mappedTags.map((id) => ({ id })) } : undefined,
        },
        select: { id: true },
      });
      taskMap.set(src.id, created.id);

      if (src.checklist.length) {
        await tx.checklistItem.createMany({
          data: src.checklist.map((item) => ({
            taskId: created.id,
            label: item.label,
            done: false,
            rank: item.rank,
          })),
        });
      }

      const values = src.fieldValues
        .map((fv) => {
          const newFieldId = fieldMap.get(fv.fieldId);
          if (!newFieldId) return null;
          // Les valeurs USER ne sont pas copiées entre projets (membres potentiellement différents).
          return {
            taskId: created.id,
            fieldId: newFieldId,
            textValue: fv.textValue,
            numberValue: fv.numberValue,
            dateValue: fv.dateValue,
            boolValue: fv.boolValue,
            userValue: null,
          };
        })
        .filter((v): v is NonNullable<typeof v> => v !== null);
      if (values.length) {
        await tx.customFieldValue.createMany({ data: values });
      }
    }

    if (seq > 0) {
      await tx.project.update({ where: { id: project.id }, data: { taskSeq: seq } });
    }
  }

  return project;
}

/**
 * Duplication profonde transactionnelle d'une tâche (ou création depuis une tâche modèle) :
 * copie description, priorité, étiquettes, estimation, champs personnalisés, checklists (réinitialisées)
 * et sous-tâches (avec leurs checklists réinitialisées).
 */
export async function duplicateTaskDeep(
  tx: Prisma.TransactionClient,
  input: {
    sourceTaskId: string;
    actorId: string;
    targetStatusId?: string;
    title?: string;
  },
): Promise<{ id: string; number: number; projectId: string }> {
  const src = await tx.task.findUnique({
    where: { id: input.sourceTaskId },
    include: {
      tags: { select: { id: true } },
      checklist: { orderBy: { rank: "asc" } },
      fieldValues: true,
      subtasks: {
        where: { archivedAt: null },
        orderBy: { number: "asc" },
        include: {
          tags: { select: { id: true } },
          checklist: { orderBy: { rank: "asc" } },
        },
      },
    },
  });
  if (!src) throw new Error("TASK_NOT_FOUND");

  const statusId = input.targetStatusId ?? src.statusId;
  const status = await tx.status.findFirst({ where: { id: statusId, projectId: src.projectId }, select: { id: true } });
  if (!status) throw new Error("INVALID_STATUS");

  const existing = (await tx.task.findMany({ where: { statusId, isTemplate: false }, select: { rank: true } })).sort(byRank);
  const topRank = generateKeyBetween(null, existing[0]?.rank ?? null);

  const { taskSeq } = await tx.project.update({
    where: { id: src.projectId },
    data: { taskSeq: { increment: 1 } },
    select: { taskSeq: true },
  });

  const title = input.title?.trim() || (src.isTemplate ? src.title : `${src.title} (copie)`);
  const created = await tx.task.create({
    data: {
      projectId: src.projectId,
      number: taskSeq,
      statusId,
      ownerId: input.actorId,
      title,
      description: src.description,
      priority: src.priority,
      rank: topRank,
      estimateMin: src.estimateMin,
      isTemplate: false,
      tags: src.tags.length ? { connect: src.tags.map((t) => ({ id: t.id })) } : undefined,
    },
    select: { id: true, number: true, projectId: true },
  });

  if (src.checklist.length) {
    await tx.checklistItem.createMany({
      data: src.checklist.map((item) => ({
        taskId: created.id,
        label: item.label,
        done: false,
        rank: item.rank,
      })),
    });
  }

  if (src.fieldValues.length) {
    await tx.customFieldValue.createMany({
      data: src.fieldValues.map((fv) => ({
        taskId: created.id,
        fieldId: fv.fieldId,
        textValue: fv.textValue,
        numberValue: fv.numberValue,
        dateValue: fv.dateValue,
        boolValue: fv.boolValue,
        userValue: fv.userValue,
      })),
    });
  }

  // Copie des sous-tâches avec réinitialisation de leurs checklists.
  for (const sub of src.subtasks) {
    const nextSeq = await tx.project.update({
      where: { id: src.projectId },
      data: { taskSeq: { increment: 1 } },
      select: { taskSeq: true },
    });
    const subCol = (await tx.task.findMany({ where: { statusId: sub.statusId, isTemplate: false }, select: { rank: true } })).sort(byRank);
    const subRank = generateKeyBetween(subCol.at(-1)?.rank ?? null, null);
    const createdSub = await tx.task.create({
      data: {
        projectId: src.projectId,
        number: nextSeq.taskSeq,
        statusId: sub.statusId,
        parentId: created.id,
        ownerId: input.actorId,
        title: sub.title,
        description: sub.description,
        priority: sub.priority,
        rank: subRank,
        estimateMin: sub.estimateMin,
        isTemplate: false,
        tags: sub.tags.length ? { connect: sub.tags.map((t) => ({ id: t.id })) } : undefined,
      },
      select: { id: true },
    });
    if (sub.checklist.length) {
      await tx.checklistItem.createMany({
        data: sub.checklist.map((item) => ({
          taskId: createdSub.id,
          label: item.label,
          done: false,
          rank: item.rank,
        })),
      });
    }
  }

  await tx.activity.create({
    data: {
      projectId: src.projectId,
      taskId: created.id,
      actorId: input.actorId,
      field: "création",
      newValue: src.isTemplate ? `depuis modèle #${src.number}` : `copie de #${src.number}`,
    },
  });

  return created;
}

/** Normalise un titre de modèle pour la détection de doublons (trim, espaces multiples, casse). */
export function normalizeTemplateTitle(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Crée un modèle de tâche autonome (`isTemplate: true`) par copie profonde d'une tâche existante,
 * sans modifier ni altérer la tâche source. Si `overwriteTemplateId` est fourni, met à jour
 * le modèle existant en place.
 */
export async function saveTaskAsTemplate(
  tx: Prisma.TransactionClient,
  input: {
    sourceTaskId: string;
    projectId: string;
    actorId: string;
    title?: string;
    overwriteTemplateId?: string;
  },
): Promise<{ id: string; number: number }> {
  const src = await tx.task.findFirst({
    where: { id: input.sourceTaskId, projectId: input.projectId },
    include: {
      tags: { select: { id: true } },
      checklist: { orderBy: { rank: "asc" } },
      fieldValues: true,
      subtasks: {
        where: { archivedAt: null },
        orderBy: { number: "asc" },
        include: {
          tags: { select: { id: true } },
          checklist: { orderBy: { rank: "asc" } },
        },
      },
    },
  });
  if (!src) throw new Error("TASK_NOT_FOUND");

  const nextTitle = input.title?.trim() || src.title;
  let target: { id: string; number: number };

  if (input.overwriteTemplateId) {
    const existingTpl = await tx.task.findFirst({
      where: {
        id: input.overwriteTemplateId,
        projectId: input.projectId,
        isTemplate: true,
        parentId: null,
        archivedAt: null,
      },
      select: { id: true, number: true },
    });
    if (!existingTpl) throw new Error("TEMPLATE_NOT_FOUND");

    await tx.task.update({
      where: { id: existingTpl.id },
      data: {
        statusId: src.statusId,
        ownerId: input.actorId,
        title: nextTitle,
        description: src.description,
        priority: src.priority,
        estimateMin: src.estimateMin,
        tags: { set: src.tags.map((t) => ({ id: t.id })) },
      },
    });
    await tx.checklistItem.deleteMany({ where: { taskId: existingTpl.id } });
    await tx.customFieldValue.deleteMany({ where: { taskId: existingTpl.id } });
    await tx.task.deleteMany({ where: { parentId: existingTpl.id, projectId: input.projectId, isTemplate: true } });
    target = existingTpl;
  } else {
    const { taskSeq } = await tx.project.update({
      where: { id: input.projectId },
      data: { taskSeq: { increment: 1 } },
      select: { taskSeq: true },
    });

    const existing = (await tx.task.findMany({ where: { statusId: src.statusId, isTemplate: true }, select: { rank: true } })).sort(byRank);
    const rank = generateKeyBetween(existing.at(-1)?.rank ?? null, null);

    target = await tx.task.create({
      data: {
        projectId: input.projectId,
        number: taskSeq,
        statusId: src.statusId,
        ownerId: input.actorId,
        title: nextTitle,
        description: src.description,
        priority: src.priority,
        rank,
        estimateMin: src.estimateMin,
        isTemplate: true,
        tags: src.tags.length ? { connect: src.tags.map((t) => ({ id: t.id })) } : undefined,
      },
      select: { id: true, number: true },
    });
  }

  if (src.checklist.length) {
    await tx.checklistItem.createMany({
      data: src.checklist.map((item) => ({
        taskId: target.id,
        label: item.label,
        done: false,
        rank: item.rank,
      })),
    });
  }

  if (src.fieldValues.length) {
    await tx.customFieldValue.createMany({
      data: src.fieldValues.map((fv) => ({
        taskId: target.id,
        fieldId: fv.fieldId,
        textValue: fv.textValue,
        numberValue: fv.numberValue,
        dateValue: fv.dateValue,
        boolValue: fv.boolValue,
        userValue: fv.userValue,
      })),
    });
  }

  for (const sub of src.subtasks) {
    const nextSeq = await tx.project.update({
      where: { id: input.projectId },
      data: { taskSeq: { increment: 1 } },
      select: { taskSeq: true },
    });
    const subRank = generateKeyBetween(null, null);
    const createdSub = await tx.task.create({
      data: {
        projectId: input.projectId,
        number: nextSeq.taskSeq,
        statusId: sub.statusId,
        parentId: target.id,
        ownerId: input.actorId,
        title: sub.title,
        description: sub.description,
        priority: sub.priority,
        rank: subRank,
        estimateMin: sub.estimateMin,
        isTemplate: true,
        tags: sub.tags.length ? { connect: sub.tags.map((t) => ({ id: t.id })) } : undefined,
      },
      select: { id: true },
    });
    if (sub.checklist.length) {
      await tx.checklistItem.createMany({
        data: sub.checklist.map((item) => ({
          taskId: createdSub.id,
          label: item.label,
          done: false,
          rank: item.rank,
        })),
      });
    }
  }

  return target;
}
