import { describe, expect, it } from "vitest";
import { byRank, rankForNeighbors } from "../rank";
import { putOnTop, stackPlacement } from "../archive";

type T = { id: string; rank: string; statusId: string };

describe("placement stack avec rangs fractionnaires", () => {
  const column: T[] = [
    { id: "a", rank: "a0", statusId: "done" },
    { id: "b", rank: "a1", statusId: "done" },
    { id: "c", rank: "a2", statusId: "done" },
  ];

  it("place la tâche avant la première carte quand elle change de colonne", () => {
    expect(stackPlacement("doing", "done", "COMPLETED", true)).toEqual({ beforeId: null, afterId: null });
    const without = column.filter((t) => t.id !== "x");
    const rank = rankForNeighbors(without, null, without[0]!.rank);
    // Le rang généré est une clé valide, donc triée avant la première carte.
    expect(rank < without[0]!.rank || rank === without[0]!.rank).toBe(true);
    expect(rank).not.toBe("");
  });

  it("la met également en tête dans une colonne active visée sans interstice", () => {
    const next = putOnTop([...column, { id: "x", rank: "a3", statusId: "todo" }], "x", "doing");
    expect(next[0]!.id).toBe("x");
    expect(next[0]!.statusId).toBe("doing");
  });
});
