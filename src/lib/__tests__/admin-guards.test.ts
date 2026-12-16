import { describe, expect, it } from "vitest";
import { assertNotLastActiveAdmin } from "../admin-guards";

function tx(activeAdmins: number, role: "ADMIN" | "USER" = "ADMIN") {
  return {
    user: {
      findUnique: async () => ({ role, disabled: false }),
      count: async () => activeAdmins,
    },
  } as never;
}

describe("assertNotLastActiveAdmin", () => {
  it("refuse de désactiver le dernier ADMIN actif", async () => {
    await expect(assertNotLastActiveAdmin(tx(1), "u1", { disabled: true })).rejects.toThrow("LAST_ACTIVE_ADMIN");
  });

  it("refuse de rétrograder le dernier ADMIN actif", async () => {
    await expect(assertNotLastActiveAdmin(tx(1), "u1", { role: "USER" })).rejects.toThrow("LAST_ACTIVE_ADMIN");
  });

  it("autorise si un autre ADMIN actif subsiste", async () => {
    await expect(assertNotLastActiveAdmin(tx(2), "u1", { disabled: true })).resolves.toBeUndefined();
  });

  it("ne bloque pas la désactivation d'un utilisateur non admin", async () => {
    await expect(assertNotLastActiveAdmin(tx(1, "USER"), "u1", { disabled: true })).resolves.toBeUndefined();
  });

  it("ne bloque pas une simple modification de nom", async () => {
    await expect(assertNotLastActiveAdmin(tx(1), "u1", { name: "Autre nom" } as never)).resolves.toBeUndefined();
  });
});
