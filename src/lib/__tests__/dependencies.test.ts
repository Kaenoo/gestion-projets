import { describe, expect, it } from "vitest";
import { createsCycleInMemory, type Edge } from "../dependencies";

describe("createsCycleInMemory", () => {
  it("refuse l'auto-dépendance", async () => {
    await expect(createsCycleInMemory("a", "a", [])).resolves.toBe(true);
  });

  it("accepte une dépendance simple sans cycle", async () => {
    const edges: Edge[] = [];
    await expect(createsCycleInMemory("a", "b", edges)).resolves.toBe(false);
  });

  it("détecte un cycle direct A->B puis B->A", async () => {
    const edges: Edge[] = [{ blockerId: "a", blockedId: "b" }];
    await expect(createsCycleInMemory("b", "a", edges)).resolves.toBe(true);
  });

  it("détecte un cycle transitif A->B->C puis C->A", async () => {
    const edges: Edge[] = [
      { blockerId: "a", blockedId: "b" },
      { blockerId: "b", blockedId: "c" },
    ];
    await expect(createsCycleInMemory("c", "a", edges)).resolves.toBe(true);
  });

  it("accepte une chaîne sans cycle", async () => {
    const edges: Edge[] = [
      { blockerId: "a", blockedId: "b" },
      { blockerId: "b", blockedId: "c" },
    ];
    await expect(createsCycleInMemory("a", "c", edges)).resolves.toBe(false);
    await expect(createsCycleInMemory("d", "a", edges)).resolves.toBe(false);
  });

  it("détecte un cycle dans un graphe plus large", async () => {
    const edges: Edge[] = [
      { blockerId: "a", blockedId: "b" },
      { blockerId: "b", blockedId: "c" },
      { blockerId: "c", blockedId: "d" },
      { blockerId: "x", blockedId: "y" },
    ];
    await expect(createsCycleInMemory("d", "b", edges)).resolves.toBe(true);
    await expect(createsCycleInMemory("d", "x", edges)).resolves.toBe(false);
  });
});
