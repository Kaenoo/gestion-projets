import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { activityJson, diffTaskChanges } from "../task-fields";

describe("diffTaskChanges", () => {
  const before = {
    title: "Ancien titre",
    priority: "NORMAL",
    dueDate: new Date("2026-01-01T00:00:00.000Z"),
    ownerId: "u1",
    description: "texte",
  };

  it("ne rapporte que les champs envoyés et réellement modifiés", () => {
    const changes = diffTaskChanges(before, {
      title: "Nouveau titre",
      priority: "NORMAL",
      dueDate: "2026-01-02T00:00:00.000Z",
    });
    expect(changes.map((c) => c.field)).toEqual(["title", "dueDate"]);
    expect(changes[0]).toMatchObject({ label: "titre", oldValue: "Ancien titre", newValue: "Nouveau titre" });
    expect(changes[1].oldValue).toBe("2026-01-01T00:00:00.000Z");
  });

  it("ignore les champs absents et gère la mise à null", () => {
    const changes = diffTaskChanges(before, { ownerId: null, description: "texte" });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ field: "ownerId", oldValue: "u1", newValue: null });
  });
});

describe("activityJson", () => {
  it("utilise le marqueur Prisma pour un champ Json null", () => {
    expect(activityJson(null)).toBe(Prisma.DbNull);
    expect(activityJson(undefined)).toBe(Prisma.DbNull);
  });

  it("conserve les valeurs scalaires", () => {
    expect(activityJson("texte")).toBe("texte");
    expect(activityJson(3)).toBe(3);
  });
});
