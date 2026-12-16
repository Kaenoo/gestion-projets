import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "../crypto";

describe("crypto AES-256-GCM", () => {
  it("chiffre et déchiffre un secret avec IV unique", () => {
    const secret = "cle-de-test-tres-longue-2026";
    const c1 = encryptSecret("MotDePasseSMTP!42", secret);
    const c2 = encryptSecret("MotDePasseSMTP!42", secret);
    expect(c1).not.toBe(c2);
    expect(c1.startsWith("v1:")).toBe(true);
    expect(decryptSecret(c1, secret)).toBe("MotDePasseSMTP!42");
    expect(decryptSecret(c2, secret)).toBe("MotDePasseSMTP!42");
  });

  it("refuse un déchiffrement avec une mauvaise clé ou un texte altéré", () => {
    const c = encryptSecret("secret", "cle-A");
    expect(decryptSecret(c, "cle-B")).toBeNull();
    expect(decryptSecret(`${c}x`, "cle-A")).toBeNull();
    expect(decryptSecret("format-invalide", "cle-A")).toBeNull();
  });
});
