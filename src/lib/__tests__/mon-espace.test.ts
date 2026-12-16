import { describe, expect, it } from "vitest";
import { groupMonEspaceTasks, NO_DUE_DATE_LABEL, type MonEspaceTaskLike } from "../mon-espace";

function mkTask(id: string, dueDate: string | null, priority = "NORMAL", projectName = "Alpha"): MonEspaceTaskLike {
  return { id, dueDate, priority, project: { name: projectName } };
}

describe("groupMonEspaceTasks", () => {
  it("trie strictement par date chronologique multi-années (déc. → janv.) avec retards en premier et Sans échéance en dernier", () => {
    const tasks = [
      mkTask("no-date-1", null),
      mkTask("jan-03", "2027-01-03T12:00:00.000Z"),
      mkTask("dec-18", "2026-12-18T12:00:00.000Z"),
      mkTask("no-date-2", null),
      mkTask("overdue-dec-10", "2026-12-10T12:00:00.000Z"),
      mkTask("jan-02", "2027-01-02T12:00:00.000Z"),
      mkTask("dec-16", "2026-12-16T12:00:00.000Z"),
    ];

    const groups = groupMonEspaceTasks(tasks, "echeance");

    expect(groups.map((g) => g.key)).toEqual([
      "2026-12-10",
      "2026-12-16",
      "2026-12-18",
      "2027-01-02",
      "2027-01-03",
      "__NO_DUE_DATE__",
    ]);
    expect(groups.at(-1)?.label).toBe(NO_DUE_DATE_LABEL);
    expect(groups.at(-1)?.tasks.map((t) => t.id)).toEqual(["no-date-1", "no-date-2"]);
  });

  it("regroupe les tâches d'un même jour sans mélanger deux années différentes", () => {
    const tasks = [
      mkTask("y2027", "2027-12-16T12:00:00.000Z"),
      mkTask("y2026-late", "2026-12-16T17:00:00.000Z"),
      mkTask("y2026-early", "2026-12-16T09:00:00.000Z"),
    ];

    const groups = groupMonEspaceTasks(tasks, "echeance");

    expect(groups.map((g) => g.key)).toEqual(["2026-12-16", "2027-12-16"]);
    expect(groups[0]?.tasks.map((t) => t.id)).toEqual(["y2026-early", "y2026-late"]);
  });

  it("place toujours Sans échéance en dernier même s'il n'y a que des tâches sans échéance ou mélangées", () => {
    const onlyUndated = groupMonEspaceTasks([mkTask("a", null)], "echeance");
    expect(onlyUndated).toHaveLength(1);
    expect(onlyUndated[0]?.label).toBe(NO_DUE_DATE_LABEL);

    const mixed = groupMonEspaceTasks([mkTask("u", null), mkTask("d", "2025-05-01T12:00:00.000Z")], "echeance");
    expect(mixed.map((g) => g.key)).toEqual(["2025-05-01", "__NO_DUE_DATE__"]);
  });

  it("trie les groupes par priorité décroissante d'urgence et par projet alphabétiquement", () => {
    const tasks = [
      mkTask("1", null, "LOW", "Zeta"),
      mkTask("2", null, "URGENT", "Alpha"),
      mkTask("3", null, "HIGH", "Beta"),
    ];

    expect(groupMonEspaceTasks(tasks, "priorite").map((g) => g.key)).toEqual(["URGENT", "HIGH", "LOW"]);
    expect(groupMonEspaceTasks(tasks, "projet").map((g) => g.label)).toEqual(["Alpha", "Beta", "Zeta"]);
  });
});
