import { priorityLabel, shortDate } from "./labels";

export type MonEspaceGroupBy = "echeance" | "priorite" | "projet";

export type MonEspaceTaskLike = {
  id: string;
  dueDate: string | null;
  priority: string;
  project: { name: string };
};

export type MonEspaceGroup<T extends MonEspaceTaskLike> = {
  key: string;
  label: string;
  tasks: T[];
};

const PRIORITY_ORDER: Record<string, number> = {
  URGENT: 0,
  HIGH: 1,
  NORMAL: 2,
  LOW: 3,
  NONE: 4,
};

const NO_DUE_DATE_KEY = "__NO_DUE_DATE__";
export const NO_DUE_DATE_LABEL = "Sans échéance";

function parseDateBucket(iso: string): { key: string; sortTime: number; label: string } | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const sortTime = new Date(year, month, day).getTime();
  return { key, sortTime, label: shortDate(iso) };
}

/**
 * Regroupe et trie les tâches de « Mon Espace » :
 * - Par échéance : tri strictement chronologique croissant (retards en premier,
 *   dates à venir multi-années dans l'ordre réel), et « Sans échéance » toujours en fin de liste.
 * - Par priorité : de Urgente à Aucune.
 * - Par projet : ordre alphabétique français.
 */
export function groupMonEspaceTasks<T extends MonEspaceTaskLike>(
  tasks: T[],
  groupBy: MonEspaceGroupBy,
): MonEspaceGroup<T>[] {
  if (groupBy === "echeance") {
    const map = new Map<string, { label: string; sortTime: number; tasks: T[] }>();
    for (const task of tasks) {
      const bucket = task.dueDate ? parseDateBucket(task.dueDate) : null;
      const key = bucket ? bucket.key : NO_DUE_DATE_KEY;
      const existing = map.get(key);
      if (existing) {
        existing.tasks.push(task);
      } else {
        map.set(key, {
          label: bucket ? bucket.label : NO_DUE_DATE_LABEL,
          sortTime: bucket ? bucket.sortTime : Number.POSITIVE_INFINITY,
          tasks: [task],
        });
      }
    }

    return [...map.entries()]
      .sort((a, b) => a[1].sortTime - b[1].sortTime)
      .map(([key, group]) => ({
        key,
        label: group.label,
        tasks: key === NO_DUE_DATE_KEY
          ? group.tasks
          : [...group.tasks].sort(
              (a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime(),
            ),
      }));
  }

  if (groupBy === "priorite") {
    const map = new Map<string, { label: string; order: number; tasks: T[] }>();
    for (const task of tasks) {
      const key = task.priority;
      const existing = map.get(key);
      if (existing) {
        existing.tasks.push(task);
      } else {
        map.set(key, {
          label: priorityLabel(key),
          order: PRIORITY_ORDER[key] ?? 99,
          tasks: [task],
        });
      }
    }
    return [...map.entries()]
      .sort((a, b) => a[1].order - b[1].order)
      .map(([key, group]) => ({ key, label: group.label, tasks: group.tasks }));
  }

  const map = new Map<string, { label: string; tasks: T[] }>();
  for (const task of tasks) {
    const key = task.project.name;
    const existing = map.get(key);
    if (existing) {
      existing.tasks.push(task);
    } else {
      map.set(key, { label: key, tasks: [task] });
    }
  }
  return [...map.entries()]
    .sort((a, b) => a[1].label.localeCompare(b[1].label, "fr"))
    .map(([key, group]) => ({ key, label: group.label, tasks: group.tasks }));
}
