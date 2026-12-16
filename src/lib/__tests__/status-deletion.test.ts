import { describe, expect, it } from "vitest";
import { checkStatusDeletion } from "../status-deletion";

const base = { statusId: "s1", targetStatusId: null, taskCount: 0, statusCount: 3 };

describe("checkStatusDeletion", () => {
  it("autorise la suppression d'un statut vide", () => {
    expect(checkStatusDeletion(base)).toEqual({ ok: true, plan: { action: "delete" } });
  });

  it("refuse la suppression du dernier statut", () => {
    expect(checkStatusDeletion({ ...base, statusCount: 1 })).toEqual({ ok: false, reason: "LAST_STATUS" });
  });

  it("bloque si des tâches sont rattachées et qu'aucune cible n'est fournie", () => {
    expect(checkStatusDeletion({ ...base, taskCount: 2 })).toEqual({ ok: false, reason: "NEEDS_TARGET" });
  });

  it("refuse la réaffectation vers le même statut", () => {
    expect(checkStatusDeletion({ ...base, taskCount: 1, targetStatusId: "s1" })).toEqual({ ok: false, reason: "SAME_STATUS" });
  });

  it("impose une réaffectation explicite quand des tâches existent", () => {
    expect(checkStatusDeletion({ ...base, taskCount: 4, targetStatusId: "s2" })).toEqual({
      ok: true,
      plan: { action: "reassign", targetStatusId: "s2" },
    });
  });
});
