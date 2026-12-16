import { db } from "./db";

export type Edge = { blockerId: string; blockedId: string };

/**
 * Vrai si ajouter "blockerId bloque blockedId" créerait une boucle,
 * en parcourant le graphe des dépendances existantes.
 */
export function cycleWouldForm(
  blockerId: string,
  blockedId: string,
  outgoing: (id: string) => string[] | Promise<string[]>,
): Promise<boolean> {
  return walk(blockerId, blockedId, outgoing);
}

async function walk(
  blockerId: string,
  start: string,
  outgoing: (id: string) => string[] | Promise<string[]>,
): Promise<boolean> {
  const seen = new Set<string>();
  let frontier = [start];
  while (frontier.length) {
    if (frontier.includes(blockerId)) return true;
    for (const id of frontier) seen.add(id);
    const next: string[] = [];
    for (const id of frontier) {
      for (const n of await outgoing(id)) {
        if (!seen.has(n)) next.push(n);
      }
    }
    frontier = [...new Set(next)];
  }
  return false;
}

/** Vrai si « blockerId bloque blockedId » créerait une boucle (lecture en base). */
export async function createsCycle(blockerId: string, blockedId: string): Promise<boolean> {
  if (blockerId === blockedId) return true;
  return walk(blockerId, blockedId, async (id) => {
    const rows = await db.dependency.findMany({ where: { blockerId: id }, select: { blockedId: true } });
    return rows.map((r) => r.blockedId);
  });
}

/** Version pure pour tests : graphe complet en mémoire. */
export async function createsCycleInMemory(blockerId: string, blockedId: string, edges: Edge[]): Promise<boolean> {
  if (blockerId === blockedId) return true;
  const map = new Map<string, string[]>();
  for (const e of edges) {
    const list = map.get(e.blockerId) ?? [];
    list.push(e.blockedId);
    map.set(e.blockerId, list);
  }
  return walk(blockerId, blockedId, (id) => map.get(id) ?? []);
}
