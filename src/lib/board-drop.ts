import { arrayMove } from "@dnd-kit/sortable";
import { byRank, rankForNeighbors } from "./rank";

export type BoardCard = { id: string; rank: string };

export type ReorderPlan<T extends BoardCard> = {
  reordered: T[];
  beforeId: string | null;
  afterId: string | null;
  rank: string;
};

/**
 * Plan de réordonnancement dans une colonne active.
 * `beforeId`/`afterId` sont les voisins de la carte après le déplacement :
 * le serveur calcule son rang entre ces deux cartes.
 */
export function planColumnReorder<T extends BoardCard>(
  columnTasks: readonly T[],
  oldIndex: number,
  newIndex: number,
): ReorderPlan<T> | null {
  if (!Number.isInteger(oldIndex) || !Number.isInteger(newIndex)) return null;
  if (oldIndex < 0 || newIndex < 0 || oldIndex >= columnTasks.length || newIndex >= columnTasks.length) return null;
  if (oldIndex === newIndex) return null;

  const reordered = arrayMove([...columnTasks], oldIndex, newIndex);
  const beforeId = reordered[newIndex - 1]?.id ?? null;
  const afterId = reordered[newIndex + 1]?.id ?? null;
  const without = columnTasks.filter((t) => t.id !== columnTasks[oldIndex]!.id).sort(byRank);
  return { reordered, beforeId, afterId, rank: rankForNeighbors(without, beforeId, afterId) };
}

/**
 * Insertion optimiste : même sémantique que le serveur (après `beforeId`,
 * avant `afterId`). Utilisée par le cache pour refléter exactement le PATCH.
 */
export function placeAmongNeighbors<T extends BoardCard>(
  column: readonly T[],
  moved: T,
  beforeId: string | null,
  afterId: string | null,
): T[] {
  const without = column.filter((t) => t.id !== moved.id).sort(byRank);
  let index = without.length;
  if (beforeId) {
    const i = without.findIndex((t) => t.id === beforeId);
    if (i >= 0) index = i + 1;
  } else if (afterId) {
    const i = without.findIndex((t) => t.id === afterId);
    if (i >= 0) index = i;
  }
  return [...without.slice(0, index), moved, ...without.slice(index)];
}
