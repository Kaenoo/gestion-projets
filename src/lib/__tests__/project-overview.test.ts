import { describe, expect, it } from "vitest";
import {
  computeMilestoneProgress,
  computeOverviewStats,
  isMilestoneOverdue,
} from "../project-overview";

describe("Statistiques de la vue Aperçu projet", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");

  it("calcule les compteurs par catégorie et les retards tout en excluant strictement isTemplate: true", () => {
    const stats = computeOverviewStats(
      [
        // Tâches réelles
        { isTemplate: false, dueDate: "2026-12-10T00:00:00.000Z", status: { category: "BACKLOG" } }, // todo + overdue
        { isTemplate: false, dueDate: "2026-12-16T00:00:00.000Z", status: { category: "UNSTARTED" } }, // todo, due today (pas en retard)
        { isTemplate: false, dueDate: "2026-12-14T00:00:00.000Z", status: { category: "STARTED" } }, // inProgress + overdue
        { isTemplate: false, dueDate: "2026-12-20T00:00:00.000Z", status: { category: "STARTED" } }, // inProgress
        { isTemplate: false, dueDate: "2026-12-01T00:00:00.000Z", status: { category: "COMPLETED" } }, // completed (pas en retard)
        { isTemplate: false, dueDate: "2026-12-02T00:00:00.000Z", status: { category: "COMPLETED" } }, // completed
        { isTemplate: false, dueDate: "2026-12-01T00:00:00.000Z", status: { category: "CANCELED" } }, // canceled (pas en retard)
        // Tâches modèles : doivent être strictement exclues !
        { isTemplate: true, dueDate: "2026-12-01T00:00:00.000Z", status: { category: "UNSTARTED" } },
        { isTemplate: true, dueDate: "2026-12-01T00:00:00.000Z", status: { category: "STARTED" } },
        { isTemplate: true, dueDate: "2026-12-01T00:00:00.000Z", status: { category: "COMPLETED" } },
        // Tâche archivée : exclue
        { isTemplate: false, archivedAt: "2026-12-12T00:00:00.000Z", dueDate: "2026-12-01T00:00:00.000Z", status: { category: "UNSTARTED" } },
      ],
      now,
    );

    expect(stats).toEqual({
      total: 7,
      todo: 2,
      inProgress: 2,
      completed: 2,
      canceled: 1,
      overdue: 2,
      completionPercent: 33, // 2 / (7 - 1) = 33%
    });
  });

  it("retourne 0 % lorsqu'il n'y a aucune tâche réelle", () => {
    const stats = computeOverviewStats(
      [{ isTemplate: true, dueDate: "2026-12-01T00:00:00.000Z", status: { category: "COMPLETED" } }],
      now,
    );
    expect(stats.total).toBe(0);
    expect(stats.completionPercent).toBe(0);
  });

  it("calcule la progression d'un jalon en excluant les tâches modèles et détecte les jalons en retard", () => {
    const progress = computeMilestoneProgress([
      { isTemplate: false, status: { category: "COMPLETED" } },
      { isTemplate: false, status: { category: "STARTED" } },
      { isTemplate: true, status: { category: "COMPLETED" } },
    ]);
    expect(progress).toEqual({ totalTasks: 2, completedTasks: 1, percent: 50 });

    expect(isMilestoneOverdue({ status: "OPEN", dueDate: "2026-12-15T00:00:00.000Z" }, now)).toBe(true);
    expect(isMilestoneOverdue({ status: "OPEN", dueDate: "2026-12-16T00:00:00.000Z" }, now)).toBe(false);
    expect(isMilestoneOverdue({ status: "REACHED", dueDate: "2026-12-01T00:00:00.000Z" }, now)).toBe(false);
  });
});
