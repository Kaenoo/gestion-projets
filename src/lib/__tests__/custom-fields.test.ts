import { describe, expect, it } from "vitest";
import { extractFieldValue, validateCustomFieldValue } from "../custom-fields";

describe("validateCustomFieldValue", () => {
  it("valide TEXT et vide la valeur si chaîne blanche", () => {
    const ok = validateCustomFieldValue({ type: "TEXT", options: [] }, "  Client A  ");
    expect(ok).toMatchObject({ ok: true, data: { textValue: "Client A" }, display: "Client A" });
    const cleared = validateCustomFieldValue({ type: "TEXT", options: [] }, "   ");
    expect(cleared).toMatchObject({ ok: true, data: { textValue: null }, display: null });
    expect(validateCustomFieldValue({ type: "TEXT", options: [] }, 123).ok).toBe(false);
  });

  it("valide NUMBER avec point ou virgule", () => {
    expect(validateCustomFieldValue({ type: "NUMBER", options: [] }, "12,5")).toMatchObject({
      ok: true,
      data: { numberValue: 12.5 },
    });
    expect(validateCustomFieldValue({ type: "NUMBER", options: [] }, "pas-un-nombre").ok).toBe(false);
  });

  it("valide DATE ISO et YYYY-MM-DD", () => {
    const res = validateCustomFieldValue({ type: "DATE", options: [] }, "2026-06-15");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.dateValue?.toISOString().slice(0, 10)).toBe("2026-06-15");
    }
    expect(validateCustomFieldValue({ type: "DATE", options: [] }, "invalid-date").ok).toBe(false);
  });

  it("refuse les options hors liste pour SELECT", () => {
    const field = { type: "SELECT" as const, options: ["S", "M", "L"] };
    expect(validateCustomFieldValue(field, "M")).toMatchObject({ ok: true, data: { textValue: "M" } });
    expect(validateCustomFieldValue(field, "XL").ok).toBe(false);
  });

  it("valide BOOLEAN strictement", () => {
    expect(validateCustomFieldValue({ type: "BOOLEAN", options: [] }, true)).toMatchObject({
      ok: true,
      data: { boolValue: true },
      display: "Oui",
    });
    expect(validateCustomFieldValue({ type: "BOOLEAN", options: [] }, false)).toMatchObject({
      ok: true,
      data: { boolValue: false },
      display: "Non",
    });
    expect(validateCustomFieldValue({ type: "BOOLEAN", options: [] }, "true").ok).toBe(false);
  });

  it("valide USER contre les collaborateurs du projet", () => {
    const allowed = new Set(["u1", "u2"]);
    expect(validateCustomFieldValue({ type: "USER", options: [] }, "u1", allowed)).toMatchObject({
      ok: true,
      data: { userValue: "u1" },
    });
    expect(validateCustomFieldValue({ type: "USER", options: [] }, "outsider", allowed).ok).toBe(false);
  });

  it("extrait les valeurs typées pour l'affichage", () => {
    expect(extractFieldValue("DATE", { dateValue: new Date("2026-06-15T00:00:00Z") })).toBe("2026-06-15");
    expect(extractFieldValue("NUMBER", { numberValue: 42 })).toBe(42);
    expect(extractFieldValue("BOOLEAN", { boolValue: false })).toBe(false);
  });
});
