import { describe, expect, it } from "vitest";
import {
  archiveCutoff,
  isTerminal,
  isValidAutoArchiveDays,
  nextCompletedAt,
  putOnTop,
  shouldAutoArchive,
  stackPlacement,
} from "../archive";

const now = new Date("2026-12-15T12:00:00.000Z");

describe("cycle de vie et archivage doux", () => {
  it("distingue les colonnes terminales", () => {
    expect(isTerminal("COMPLETED")).toBe(true);
    expect(isTerminal("CANCELED")).toBe(true);
    expect(isTerminal("STARTED")).toBe(false);
    expect(isTerminal("inconnu")).toBe(false);
  });

  it("n'autorise que les valeurs d'auto-archivage prévues", () => {
    expect(isValidAutoArchiveDays(null)).toBe(true);
    expect(isValidAutoArchiveDays(7)).toBe(true);
    expect(isValidAutoArchiveDays(14)).toBe(true);
    expect(autoArchiveDays30()).toBe(true);
    expect(isValidAutoArchiveDays(90)).toBe(true);
    expect(isValidAutoArchiveDays(3)).toBe(false);
  });

  function autoArchiveDays30() {
    return isValidAutoArchiveDays(30);
  }

  it("calcule un seuil et n'archive jamais si le réglage est désactivé", () => {
    const cutoff = archiveCutoff(now, 7);
    expect(cutoff?.toISOString()).toBe("2026-12-08T12:00:00.000Z");
    expect(archiveCutoff(now, null)).toBeNull();
    const old = { completedAt: new Date("2026-12-01T00:00:00.000Z"), archivedAt: null };
    expect(shouldAutoArchive(old, cutoff)).toBe(true);
    expect(shouldAutoArchive(old, null)).toBe(false);
    expect(shouldAutoArchive({ ...old, archivedAt: now }, cutoff)).toBe(false);
    expect(shouldAutoArchive({ completedAt: new Date("2026-12-14T00:00:00.000Z"), archivedAt: null }, cutoff)).toBe(false);
  });

  it("datte la complétion et l'efface au retour en colonne active", () => {
    const categories = new Map([["done", "COMPLETED"], ["cancel", "CANCELED"], ["doing", "STARTED"]]);
    expect(nextCompletedAt("doing", "done", categories, null, now)).toBe(now);
    expect(nextCompletedAt("doing", "done", categories, null, now)).toBeInstanceOf(Date);
    expect(nextCompletedAt("done", "doing", categories, now, now)).toBeNull();
    expect(nextCompletedAt("done", "done", categories, null, now)).toBeNull();
  });
});

describe("positionnement stack", () => {
  it("met la tâche en tête de la colonne cible", () => {
    const tasks = [
      { id: "a", statusId: "todo" },
      { id: "b", statusId: "todo" },
      { id: "c", statusId: "done" },
    ];
    expect(putOnTop(tasks, "a", "done").map((t) => `${t.id}@${t.statusId}`))
      .toEqual(["a@done", "b@todo", "c@done"]);
  });

  it("impose le stack au changement de colonne et autorise le tri dans les colonnes actives", () => {
    expect(stackPlacement("todo", "done", "COMPLETED", false)).toEqual({ beforeId: null, afterId: null });
    expect(stackPlacement("todo", "done", "CANCELED", false)).toEqual({ beforeId: null, afterId: null });
    expect(stackPlacement("todo", "doing", "STARTED", false)).toEqual({ beforeId: null, afterId: null });
    expect(stackPlacement("doing", "doing", "STARTED", true)).toBeNull();
    expect(stackPlacement("done", "done", "COMPLETED", true)).toBeNull();
  });
});
