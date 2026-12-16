import { describe, expect, it } from "vitest";
import { normalizeMarkdown, sameMarkdown } from "../markdown";

describe("normalisation Markdown", () => {
  it("uniformise les fins de ligne et les espaces insécables", () => {
    expect(normalizeMarkdown("A\r\nB\u00a0C")).toBe("A\nB C");
  });

  it("réduit les lignes vides superflues", () => {
    expect(normalizeMarkdown("A\n\n\n\nB")).toBe("A\n\nB");
  });

  it("ignore les différences uniquement de mise en forme", () => {
    expect(sameMarkdown("  A\u00a0B\n\n\n", "A B")).toBe(true);
  });

  it("conserve les retours forcés Markdown (deux espaces en fin de ligne)", () => {
    expect(sameMarkdown("A  \nB", "A\nB")).toBe(false);
  });

  it("détecte un vrai changement de contenu", () => {
    expect(sameMarkdown("A", "B")).toBe(false);
  });
});
