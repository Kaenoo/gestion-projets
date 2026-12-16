import { Prisma } from "@prisma/client";
import { activityJson } from "./task-fields";

/** Fenêtre de fusion des modifications successives de description par le même auteur. */
export const DESCRIPTION_COALESCE_MS = 2 * 60 * 1000;

export type PreviousActivity = { actorId: string; createdAt: Date } | null;

/**
 * Vrai lorsqu'une nouvelle entrée doit mettre à jour la précédente au lieu d'en créer une autre.
 * Pur et testable : aucune lecture base de données ici.
 */
export function shouldCoalesceActivity(
  field: string,
  previous: PreviousActivity,
  actorId: string,
  now: Date,
): boolean {
  if (!previous || field !== "description" || previous.actorId !== actorId) return false;
  const age = now.getTime() - previous.createdAt.getTime();
  return age >= 0 && age < DESCRIPTION_COALESCE_MS;
}

export type ActivityInput = {
  projectId: string;
  taskId: string;
  actorId: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
};

/** Écrit une activité en fusionnant les rafales de description du même auteur. */
export async function recordTaskActivity(tx: Prisma.TransactionClient, input: ActivityInput): Promise<void> {
  const now = new Date();
  const previous = await tx.activity.findFirst({
    where: { taskId: input.taskId, field: input.field },
    orderBy: { createdAt: "desc" },
    select: { id: true, actorId: true, createdAt: true },
  });

  const data = {
    oldValue: activityJson(input.oldValue),
    newValue: activityJson(input.newValue),
  };

  if (shouldCoalesceActivity(input.field, previous, input.actorId, now)) {
    await tx.activity.update({
      where: { id: previous!.id },
      data: {
        ...data,
        createdAt: now,
        actorId: input.actorId,
        projectId: input.projectId,
      },
    });
    return;
  }

  await tx.activity.create({
    data: {
      projectId: input.projectId,
      taskId: input.taskId,
      actorId: input.actorId,
      field: input.field,
      ...data,
      createdAt: now,
    },
  });
}
