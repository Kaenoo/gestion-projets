/**
 * Calculs purs pour l'onglet « Aperçu » d'un projet.
 * Exclut strictement les tâches modèles (`isTemplate: true`) ainsi que les tâches archivées.
 */

export type OverviewTaskInput = {
  isTemplate?: boolean;
  archivedAt?: Date | string | null;
  dueDate?: Date | string | null;
  status: { category: string };
};

export type OverviewStats = {
  total: number;
  todo: number;
  inProgress: number;
  completed: number;
  canceled: number;
  overdue: number;
  completionPercent: number;
};

function startOfUtcDayMs(value: Date | string): number {
  const d = value instanceof Date ? value : new Date(value);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Vrai si la date est strictement antérieure au jour courant (comparaison à la journée UTC). */
export function isDateOverdue(dueDate: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!dueDate) return false;
  const d = dueDate instanceof Date ? dueDate : new Date(dueDate);
  if (Number.isNaN(d.getTime())) return false;
  return startOfUtcDayMs(d) < startOfUtcDayMs(now);
}

/** Calcule les compteurs d'avancement global en excluant strictement `isTemplate: true`. */
export function computeOverviewStats(tasks: OverviewTaskInput[], now: Date = new Date()): OverviewStats {
  let total = 0;
  let todo = 0;
  let inProgress = 0;
  let completed = 0;
  let canceled = 0;
  let overdue = 0;

  for (const t of tasks) {
    if (t.isTemplate) continue;
    if (t.archivedAt) continue;

    total += 1;
    const cat = t.status.category;
    if (cat === "COMPLETED") {
      completed += 1;
    } else if (cat === "CANCELED") {
      canceled += 1;
    } else if (cat === "STARTED") {
      inProgress += 1;
      if (isDateOverdue(t.dueDate, now)) overdue += 1;
    } else {
      // BACKLOG | UNSTARTED
      todo += 1;
      if (isDateOverdue(t.dueDate, now)) overdue += 1;
    }
  }

  const actionable = total - canceled;
  const completionPercent = actionable > 0 ? Math.round((completed / actionable) * 100) : 0;

  return { total, todo, inProgress, completed, canceled, overdue, completionPercent };
}

export type MilestoneTaskInput = {
  isTemplate?: boolean;
  archivedAt?: Date | string | null;
  status: { category: string };
};

export function computeMilestoneProgress(tasks: MilestoneTaskInput[]): {
  totalTasks: number;
  completedTasks: number;
  percent: number;
} {
  let totalTasks = 0;
  let completedTasks = 0;
  for (const t of tasks) {
    if (t.isTemplate) continue;
    if (t.archivedAt) continue;
    totalTasks += 1;
    if (t.status.category === "COMPLETED") completedTasks += 1;
  }
  const percent = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
  return { totalTasks, completedTasks, percent };
}

export function isMilestoneOverdue(
  milestone: { status: string; dueDate: Date | string },
  now: Date = new Date(),
): boolean {
  if (milestone.status === "REACHED") return false;
  return isDateOverdue(milestone.dueDate, now);
}
