import { describe, expect, it } from "vitest";
import { placeAmongNeighbors, planColumnReorder } from "../board-drop";
import { byRank, rankForNeighbors } from "../rank";

type Card = { id: string; rank: string };
const column = (...ids: string[]): Card[] => ids.map((id, i) => ({ id, rank: `a${i}` }));

function expectMove(
  ids: string[],
  oldIndex: number,
  newIndex: number,
  expected: string[],
  beforeId: string | null,
  afterId: string | null,
) {
  const cards = column(...ids);
  const plan = planColumnReorder(cards, oldIndex, newIndex);
  expect(plan).not.toBeNull();
  expect(plan!.reordered.map((t) => t.id)).toEqual(expected);
  expect(plan!.beforeId).toBe(beforeId);
  expect(plan!.afterId).toBe(afterId);

  // L'insertion optimiste du cache doit être identique à l'aperçu `arrayMove`.
  const optimistic = placeAmongNeighbors(cards, { ...cards[oldIndex]!, rank: plan!.rank }, plan!.beforeId, plan!.afterId);
  expect(optimistic.map((t) => t.id)).toEqual(expected);

  // Le rang renvoyé par le serveur doit trier exactement dans le même ordre.
  const persisted = [
    ...cards.filter((t) => t.id !== cards[oldIndex]!.id),
    { id: cards[oldIndex]!.id, rank: plan!.rank },
  ].sort(byRank);
  expect(persisted.map((t) => t.id)).toEqual(expected);
}

describe("réordonnancement dans une colonne active", () => {
  it("glisse vers le bas au milieu", () => {
    expectMove(["A", "B", "C", "D"], 0, 2, ["B", "C", "A", "D"], "C", "D");
  });

  it("glisse vers le haut au milieu", () => {
    expectMove(["A", "B", "C", "D"], 3, 1, ["A", "D", "B", "C"], "A", "B");
  });

  it("glisse vers le haut en première position", () => {
    expectMove(["A", "B", "C"], 2, 0, ["C", "A", "B"], null, "A");
  });

  it("glisse vers le bas en dernière position", () => {
    expectMove(["A", "B", "C"], 0, 2, ["B", "C", "A"], "C", null);
  });

  it("échange deux cartes adjacentes dans chaque sens", () => {
    expectMove(["A", "B", "C"], 0, 1, ["B", "A", "C"], "B", "C");
    expectMove(["A", "B", "C"], 2, 1, ["A", "C", "B"], "A", "B");
  });

  it("n'émet aucun plan pour un déplacement nul ou hors limites", () => {
    const cards = column("A", "B", "C");
    expect(planColumnReorder(cards, 1, 1)).toBeNull();
    expect(planColumnReorder(cards, -1, 1)).toBeNull();
    expect(planColumnReorder(cards, 0, 3)).toBeNull();
  });
});

describe("dépôt en tête dans une autre colonne", () => {
  it("place la carte avant la première du plateau cible", () => {
    const cards = column("A", "B");
    const first = cards[0]!;
    const rank = rankForNeighbors(cards, null, first.id);
    const optimistic = placeAmongNeighbors(cards, { id: "X", rank }, null, first.id);
    expect(optimistic.map((t) => t.id)).toEqual(["X", "A", "B"]);
    const persisted = [...cards, { id: "X", rank }].sort(byRank);
    expect(persisted.map((t) => t.id)).toEqual(["X", "A", "B"]);
  });
});
