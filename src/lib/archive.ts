/** Règles pures du cycle de vie et du positionnement stack du Patch 2.6. */

export const TERMINAL_CATEGORIES = ["COMPLETED", "CANCELED"] as const;
export type StatusCategory = (typeof TERMINAL_CATEGORIES)[number] | "BACKLOG" | "UNSTARTED" | "STARTED";

export const AUTO_ARCHIVE_OPTIONS = [null, 7, 14, 30, 90] as const;
export type AutoArchiveDays = (typeof AUTO_ARCHIVE_OPTIONS)[number];

export function isTerminal(category: string): boolean {
  return (TERMINAL_CATEGORIES as readonly string[]).includes(category);
}

/** null = Jamais ; toute autre valeur est un nombre de jours. */
export function isValidAutoArchiveDays(value: unknown): value is AutoArchiveDays {
  return value === null || AUTO_ARCHIVE_OPTIONS.includes(value as AutoArchiveDays);
}

/** Date limite d'auto-archivage ; null désactive le mécanisme. */
export function archiveCutoff(now: Date, days: number | null): Date | null {
  if (days === null || !Number.isFinite(days) || days <= 0) return null;
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

/** Une tâche est éligible si elle est terminée, ancienne et pas déjà archivée. */
export function shouldAutoArchive(
  task: { completedAt: Date | null; archivedAt: Date | null },
  cutoff: Date | null,
): boolean {
  if (!cutoff || task.archivedAt || !task.completedAt) return false;
  return task.completedAt < cutoff;
}

/**
 * Changement de statut : une colonne terminale date la tâche, un retour en
 * colonne active efface la date. Un simple réordonnancement ne la touche pas.
 */
export function nextCompletedAt(
  previousStatusId: string,
  nextStatusId: string,
  categories: Map<string, string>,
  previousCompletedAt: Date | null,
  now: Date,
): Date | null {
  if (previousStatusId === nextStatusId) return previousCompletedAt;
  return isTerminal(categories.get(nextStatusId) ?? "") ? now : null;
}

/** En mode stack, une tâche entrante se place avant toute la colonne cible. */
export function stackPlacement(
  previousStatusId: string,
  nextStatusId: string,
  category: string,
  explicitPosition: boolean,
): { beforeId: string | null; afterId: string | null } | null {
  if (previousStatusId === nextStatusId) return null;
  if (isTerminal(category)) return { beforeId: null, afterId: null };
  // Dans une colonne active, un déplacement avec position explicite est un réordonnancement.
  if (explicitPosition) return null;
  return { beforeId: null, afterId: null };
}

/** Place une tâche en tête de colonne dans une liste triée par rang. */
export function putOnTop<T extends { id: string; statusId: string }>(
  tasks: T[],
  taskId: string,
  statusId: string,
): T[] {
  const moved = tasks.find((t) => t.id === taskId);
  if (!moved) return tasks;
  const rest = tasks.filter((t) => t.id !== taskId);
  return [{ ...moved, statusId }, ...rest];
}
