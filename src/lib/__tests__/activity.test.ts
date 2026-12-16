import { describe, expect, it } from "vitest";
import type { Prisma } from "@prisma/client";
import { DESCRIPTION_COALESCE_MS, recordTaskActivity, shouldCoalesceActivity } from "../activity";

describe("regroupement de l'historique de description", () => {
  const now = new Date("2026-12-15T12:00:00.000Z");

  it("fusionne deux rafales du même auteur dans la fenêtre", () => {
    expect(shouldCoalesceActivity("description", { actorId: "u1", createdAt: new Date(now.getTime() - 30_000) }, "u1", now)).toBe(true);
  });

  it("ne fusionne ni un autre champ, ni un autre auteur, ni une entrée ancienne", () => {
    const previous = { actorId: "u1", createdAt: new Date(now.getTime() - 30_000) };
    expect(shouldCoalesceActivity("titre", previous, "u1", now)).toBe(false);
    expect(shouldCoalesceActivity("description", previous, "u2", now)).toBe(false);
    expect(shouldCoalesceActivity("description", { actorId: "u1", createdAt: new Date(now.getTime() - DESCRIPTION_COALESCE_MS - 1) }, "u1", now)).toBe(false);
    expect(shouldCoalesceActivity("description", null, "u1", now)).toBe(false);
  });

  function fakeTx(previous: { id: string; actorId: string; createdAt: Date } | null) {
    const calls: { kind: string; args: unknown }[] = [];
    const tx = {
      activity: {
        findFirst: async () => previous,
        update: async (args: unknown) => { calls.push({ kind: "update", args }); },
        create: async (args: unknown) => { calls.push({ kind: "create", args }); },
      },
    } as unknown as Prisma.TransactionClient;
    return { tx, calls };
  }

  const input = {
    projectId: "p1",
    taskId: "t1",
    actorId: "u1",
    field: "description",
    oldValue: "texte initial",
    newValue: "texte modifié",
  };

  it("met à jour la ligne existante en conservant l'ancienne valeur", async () => {
    const { tx, calls } = fakeTx({ id: "a1", actorId: "u1", createdAt: new Date(Date.now() - 5_000) });
    await recordTaskActivity(tx, input);
    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe("update");
    const args = calls[0].args as { data: { oldValue: unknown; newValue: unknown } };
    expect(args.data.oldValue).toBe("texte initial");
    expect(args.data.newValue).toBe("texte modifié");
  });

  it("crée une ligne quand l'entrée précédente appartient à un autre auteur", async () => {
    const { tx, calls } = fakeTx({ id: "a1", actorId: "u2", createdAt: new Date(Date.now() - 5_000) });
    await recordTaskActivity(tx, input);
    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe("create");
  });

  it("crée une ligne pour un champ autre que la description", async () => {
    const { tx, calls } = fakeTx({ id: "a1", actorId: "u1", createdAt: new Date(Date.now() - 5_000) });
    await recordTaskActivity(tx, { ...input, field: "titre" });
    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe("create");
  });
});
