import { generateKeyBetween } from "fractional-indexing";

export type Ranked = { id: string; rank: string };

/** Tri JS : l'invariant historique du projet est l'ordre lexicographique brut. */
export function byRank<T extends { rank: string }>(a: T, b: T): number {
  return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;
}

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Détecte des rangs dupliqués. */
export function hasDuplicateRanks(items: Ranked[]): boolean {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.rank)) return true;
    seen.add(item.rank);
  }
  return false;
}

function safeBetween(before: string | null, after: string | null): string {
  try {
    const rank = generateKeyBetween(before, after);
    // fractional-indexing can return values that violate ordering when inputs are bad;
    // guard against non-sense.
    if (before !== null && rank <= before) throw new Error("rank-not-after-before");
    if (after !== null && compareKeys(rank, after) > 0) throw new Error("rank-not-before-after");
    return rank;
  } catch {
    // Fallback: place after `before` with a fresh suffix, or before `after`, or middle.
    if (before === null && after === null) return generateKeyBetween(null, null);
    if (before === null) return generateKeyBetween(null, after);
    if (after === null) return generateKeyBetween(before, null);
    // Both present but incompatible: nudge before forward.
    return generateKeyBetween(before, null);
  }
}

/**
 * Calcule un rang entre deux voisins.
 * beforeId/afterId sont les identifiants des cartes adjacentes dans la colonne cible
 * (la carte déplacée étant déjà retirée de la liste).
 */
export function rankForNeighbors(
  sortedColumn: Ranked[],
  beforeId: string | null,
  afterId: string | null,
): string {
  const before = beforeId ? sortedColumn.find((t) => t.id === beforeId)?.rank ?? null : null;
  const after = afterId ? sortedColumn.find((t) => t.id === afterId)?.rank ?? null : null;
  // Aucun voisin avant : la carte doit précéder toute la colonne, y compris `after`.
  if (before === null && after !== null) return safeBetween(null, after);
  if (before !== null && after !== null && before >= after) {
    // Voisins incohérents (doublons / ancien ordre) : on se place après before.
    return safeBetween(before, null);
  }
  return safeBetween(before, after);
}

/** Réattribue des rangs frais et espacés en conservant l'ordre donné. */
export function rebalanceRanks<T extends Ranked>(sorted: T[]): Array<{ id: string; rank: string }> {
  let prev: string | null = null;
  const updates: Array<{ id: string; rank: string }> = [];
  for (const item of sorted) {
    const rank = generateKeyBetween(prev, null);
    updates.push({ id: item.id, rank });
    prev = rank;
  }
  return updates;
}

/** Plan de déplacement : retire la tâche, calcule son nouveau rang. */
export function planMove(
  tasks: Ranked[],
  taskId: string,
  beforeId: string | null,
  afterId: string | null,
): { rank: string; needsRebalance: boolean } {
  const column = tasks.filter((t) => t.id !== taskId).sort(byRank);
  const needsRebalance = hasDuplicateRanks(column);
  if (needsRebalance) {
    // Calcule le rang sur une projection rééquilibrée pour garantir un placement valide.
    const rebalanced = rebalanceRanks(column);
    const before = beforeId ? rebalanced.find((t) => t.id === beforeId)?.rank ?? null : null;
    const after = afterId ? rebalanced.find((t) => t.id === afterId)?.rank ?? null : null;
    return { rank: safeBetween(before, after), needsRebalance: true };
  }
  const rank = rankForNeighbors(column, beforeId, afterId);
  return { rank, needsRebalance: false };
}
