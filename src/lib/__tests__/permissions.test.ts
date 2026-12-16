import { describe, expect, it } from "vitest";
import { canGlobal, canProject } from "../permissions";

describe("canGlobal", () => {
  it("réserve l'administration à ADMIN", () => {
    expect(canGlobal("ADMIN", "users.manage")).toBe(true);
    expect(canGlobal("ADMIN", "spaces.manage")).toBe(true);
    expect(canGlobal("ADMIN", "projects.create")).toBe(true);
    expect(canGlobal("USER", "admin.access")).toBe(false);
    expect(canGlobal("USER", "users.manage")).toBe(false);
    expect(canGlobal("USER", "projects.create")).toBe(false);
  });
});

describe("canProject", () => {
  it("VIEWER lit mais n'écrit jamais", () => {
    expect(canProject("VIEWER", "project.read")).toBe(true);
    expect(canProject("VIEWER", "task.create")).toBe(false);
    expect(canProject("VIEWER", "task.update")).toBe(false);
    expect(canProject("VIEWER", "comment.write")).toBe(false);
    expect(canProject("VIEWER", "project.settings")).toBe(false);
  });

  it("MEMBER écrit sur les tâches mais pas sur les réglages", () => {
    expect(canProject("MEMBER", "task.create")).toBe(true);
    expect(canProject("MEMBER", "task.update")).toBe(true);
    expect(canProject("MEMBER", "comment.write")).toBe(true);
    expect(canProject("MEMBER", "project.settings")).toBe(false);
    expect(canProject("MEMBER", "project.members")).toBe(false);
    expect(canProject("MEMBER", "project.delete")).toBe(false);
  });

  it("MANAGER pilote réglages, membres et suppression", () => {
    for (const action of ["project.settings", "project.members", "project.delete", "task.create"] as const) {
      expect(canProject("MANAGER", action)).toBe(true);
    }
  });

  it("aucun accès sans rôle", () => {
    expect(canProject(null, "project.read")).toBe(false);
    expect(canProject(null, "project.delete")).toBe(false);
  });
});
