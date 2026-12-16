import { describe, expect, it } from "vitest";
import { byRank, hasDuplicateRanks, planMove, rankForNeighbors, rebalanceRanks } from "../rank";

describe("byRank", () => {
  it("trie par ordre lexicographique ASCII", () => {
    const items = [{ rank: "b" }, { rank: "a" }, { rank: "a0" }];
    expect(items.sort(byRank).map((i) => i.rank)).toEqual(["a", "a0", "b"]);
  });
});

describe("hasDuplicateRanks", () => {
  it("détecte les doublons", () => {
    expect(hasDuplicateRanks([{ id: "1", rank: "a" }, { id: "2", rank: "a" }])).toBe(true);
    expect(hasDuplicateRanks([{ id: "1", rank: "a" }, { id: "2", rank: "b" }])).toBe(false);
  });
});

describe("rankForNeighbors", () => {
  it("place entre deux voisins", () => {
    const col = [
      { id: "a", rank: "a0" },
      { id: "b", rank: "a1" },
      { id: "c", rank: "a2" },
    ];
    const rank = rankForNeighbors(col, "a", "b");
    expect(rank > "a0").toBe(true);
    expect(rank < "a1").toBe(true);
  });

  it("place en fin de colonne", () => {
    const col = [
      { id: "a", rank: "a0" },
      { id: "b", rank: "a1" },
    ];
    const rank = rankForNeighbors(col, "b", null);
    expect(rank > "a1").toBe(true);
  });

  it("place en début de colonne", () => {
    const col = [
      { id: "a", rank: "a0" },
      { id: "b", rank: "a1" },
    ];
    const rank = rankForNeighbors(col, null, "a");
    expect(rank < "a0").toBe(true);
  });
});

describe("rebalanceRanks", () => {
  it("génère des rangs uniques en conservant l'ordre", () => {
    const items = [
      { id: "x", rank: "m" },
      { id: "y", rank: "m" },
      { id: "z", rank: "m" },
    ];
    const updates = rebalanceRanks(items);
    expect(updates).toHaveLength(3);
    const ranks = updates.map((u) => u.rank);
    expect(new Set(ranks).size).toBe(3);
    expect([...ranks].sort()).toEqual(ranks);
  });
});

describe("planMove", () => {
  it("déposer sur la carte juste en dessous la place après (cas signalé)", () => {
    // Colonne: A, B, C. On glisse A sur B => ordre attendu B, A, C.
    const col = [
      { id: "A", rank: "a0" },
      { id: "B", rank: "a1" },
      { id: "C", rank: "a2" },
    ];
    // L'UI envoie beforeId=B, afterId=C (après la carte survolée)
    const { rank } = planMove(col, "A", "B", "C");
    expect(rank > "a1").toBe(true);
    expect(rank < "a2").toBe(true);
  });

  it("déposer sur la carte juste au dessus la place avant", () => {
    const col = [
      { id: "A", rank: "a0" },
      { id: "B", rank: "a1" },
      { id: "C", rank: "a2" },
    ];
    // Glisser C sur B => A, C, B. beforeId=A, afterId=B
    const { rank } = planMove(col, "C", "A", "B");
    expect(rank > "a0").toBe(true);
    expect(rank < "a1").toBe(true);
  });

  it("déplacer en fin de colonne", () => {
    const col = [
      { id: "A", rank: "a0" },
      { id: "B", rank: "a1" },
      { id: "C", rank: "a2" },
    ];
    const { rank } = planMove(col, "A", "C", null);
    expect(rank > "a2").toBe(true);
  });

  it("signale le besoin de rééquilibrage en cas de doublons", () => {
    const col = [
      { id: "A", rank: "a0" },
      { id: "B", rank: "a0" },
      { id: "C", rank: "a1" },
    ];
    const { needsRebalance } = planMove(col, "C", "A", "B");
    expect(needsRebalance).toBe(true);
  });

  it("placement stable quand des rangs identiques existent", () => {
    // Cas réel: rangs identiques => le tri seul est instable.
    const col = [
      { id: "A", rank: "m" },
      { id: "B", rank: "m" },
      { id: "C", rank: "m" },
    ];
    const plan = planMove(col, "A", null, "B");
    expect(plan.needsRebalance).toBe(true);
    // Le rang calculé est quand même une chaîne valide.
    expect(typeof plan.rank).toBe("string");
    expect(plan.rank.length).toBeGreaterThan(0);
  });
});
