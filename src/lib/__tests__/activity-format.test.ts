import { describe, expect, it } from "vitest";
import { activityDetailValue, formatActivity } from "../activity-format";

const actor = { name: "Administrateur" };

describe("formatage humain de l'historique", () => {
  it("affiche une modification de description sans dump Markdown", () => {
    const text = formatActivity({ field: "description", oldValue: "# Avant&nbsp;:", newValue: "# Après\n\n| A | B |", actor });
    expect(text).toBe("Administrateur a modifié la description");
    expect(text).not.toContain("| A | B |");
    expect(text).not.toContain("→");
  });

  it("traduit les statuts et priorités en libellés français", () => {
    const ctx = { statuses: { s1: "À faire", s2: "En cours" } };
    expect(formatActivity({ field: "statut", oldValue: "s1", newValue: "s2", actor }, ctx))
      .toBe("Administrateur a passé le statut de « À faire » à « En cours »");
    expect(formatActivity({ field: "priorité", oldValue: "NORMAL", newValue: "HIGH", actor }))
      .toBe("Administrateur a changé la priorité de « Normale » à « Haute »");
  });

  it("nomme les personnes et les dates", () => {
    const ctx = { users: { u1: "Marie", u2: "Paul" } };
    expect(formatActivity({ field: "assignation", oldValue: null, newValue: "u1", actor }, ctx))
      .toBe("Administrateur a assigné Marie");
    expect(formatActivity({ field: "responsable", oldValue: "u1", newValue: "u2", actor }, ctx))
      .toBe("Administrateur a transféré le responsable à Paul");
    expect(formatActivity({ field: "échéance", oldValue: null, newValue: "2026-01-31T00:00:00.000Z", actor }))
      .toBe("Administrateur a fixé l'échéance au 31/01/2026");
  });

  it("rend les autres actions lisibles", () => {
    expect(formatActivity({ field: "titre", oldValue: "Avant", newValue: "Après", actor }))
      .toBe("Administrateur a renommé la tâche de « Avant » à « Après »");
    expect(formatActivity({ field: "commentaire", oldValue: null, newValue: "long texte", actor }))
      .toBe("Administrateur a ajouté un commentaire");
    expect(formatActivity({ field: "checklist", oldValue: "Vérifier", newValue: true, actor }))
      .toBe("Administrateur a coché « Vérifier »");
    expect(formatActivity({ field: "étiquette", oldValue: "Urgent", newValue: null, actor }))
      .toBe("Administrateur a retiré l'étiquette « Urgent »");
  });

  it("nettoie le détail replié", () => {
    expect(activityDetailValue("a&nbsp;\tb")).toBe("a b");
    expect(activityDetailValue(null)).toBe("—");
  });

  it("formate les actions liées aux jalons et au temps", () => {
    const ctx = { milestones: { m1: "Livraison v1" } };
    expect(formatActivity({ field: "jalon", oldValue: null, newValue: "m1", actor }, ctx))
      .toBe("Administrateur a rattaché la tâche au jalon « Livraison v1 »");
    expect(formatActivity({ field: "jalon", oldValue: "m1", newValue: null, actor }, ctx))
      .toBe("Administrateur a retiré le jalon");
    expect(formatActivity({ field: "jalon_cree", oldValue: null, newValue: "Beta", actor }))
      .toBe("Administrateur a créé le jalon « Beta »");
    expect(formatActivity({ field: "jalon_statut", oldValue: "Beta", newValue: "REACHED", actor }))
      .toBe("Administrateur a marqué le jalon « Beta » comme atteint");
    expect(formatActivity({ field: "jalon_supprime", oldValue: "Beta", newValue: null, actor }))
      .toBe("Administrateur a supprimé le jalon « Beta »");
  });
});
