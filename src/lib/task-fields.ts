import { Prisma } from "@prisma/client";

export const TASK_FIELD_LABELS: Record<string, string> = {
  title: "titre",
  description: "description",
  priority: "priorité",
  startDate: "date de début",
  dueDate: "échéance",
  ownerId: "responsable",
  parentId: "tâche parente",
  epicId: "epic",
  milestoneId: "jalon",
  statusId: "statut",
  completedAt: "complétion",
  estimateMin: "estimation",
};

/** Prisma exige un marqueur explicite pour écrire un champ Json nullable à NULL. */
export function activityJson(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value === null || value === undefined ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}

export type ActivityChange = {
  field: string;
  oldValue: unknown;
  newValue: unknown;
  label: string;
};

function normalized(value: unknown): unknown {
  return value instanceof Date ? value.toISOString() : value ?? null;
}

/** Diff pure entre l'état lu et les champs réellement envoyés, pour l'historique. */
export function diffTaskChanges(
  before: Record<string, unknown>,
  patch: Record<string, unknown>,
): ActivityChange[] {
  const changes: ActivityChange[] = [];
  for (const [field, label] of Object.entries(TASK_FIELD_LABELS)) {
    if (!(field in patch)) continue;
    const oldValue = normalized(before[field]);
    const newValue = normalized(patch[field]);
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
    changes.push({ field, oldValue, newValue, label });
  }
  return changes;
}
