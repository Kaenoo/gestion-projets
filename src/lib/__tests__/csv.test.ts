import { describe, expect, it } from "vitest";
import {
  CSV_UTF8_BOM,
  buildCsv,
  csvResponseHeaders,
  safeCsvFilename,
  sanitizeCsvCell,
} from "../csv";

describe("CSV sécurisé et compatible Excel FR", () => {
  it("neutralise les formules dangereuses (=, +, -, @, tab, CR)", () => {
    expect(sanitizeCsvCell("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    expect(sanitizeCsvCell("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCell("-10+2")).toBe("'-10+2");
    expect(sanitizeCsvCell("@HYPERLINK(\"http://evil\")")).toBe("\"'@HYPERLINK(\"\"http://evil\"\")\"");
    expect(sanitizeCsvCell("\t=1+1")).toBe("'\t=1+1");
    expect(sanitizeCsvCell("\r=1+1")).toBe("\"'\r=1+1\"");
  });

  it("échappe correctement les points-virgules, guillemets et retours à la ligne", () => {
    expect(sanitizeCsvCell("A;B")).toBe('"A;B"');
    expect(sanitizeCsvCell('Dire "bonjour"')).toBe('"Dire ""bonjour"""');
    expect(sanitizeCsvCell("Ligne 1\nLigne 2")).toBe('"Ligne 1\nLigne 2"');
    expect(sanitizeCsvCell('=HYPERLINK("http://x";"clic")')).toBe('"\'=HYPERLINK(""http://x"";""clic"")"');
    expect(sanitizeCsvCell(null)).toBe("");
    expect(sanitizeCsvCell(undefined)).toBe("");
    expect(sanitizeCsvCell(90)).toBe("90");
  });

  it("génère un CSV UTF-8 avec BOM, séparateur point-virgule et accents préservés", () => {
    const csv = buildCsv(
      ["Tâche", "Titre", "Durée (min)", "Commentaire"],
      [
        ["#1", "Mise en œuvre été", 90, "=CMD('calc')"],
        ["#2", "Réunion; synthèse", 45, 'Note "importante"'],
      ],
    );
    expect(csv.startsWith(CSV_UTF8_BOM)).toBe(true);
    const body = csv.slice(CSV_UTF8_BOM.length);
    const lines = body.split("\r\n");
    expect(lines[0]).toBe("Tâche;Titre;Durée (min);Commentaire");
    expect(lines[1]).toBe("#1;Mise en œuvre été;90;'=CMD('calc')");
    expect(lines[2]).toBe('#2;"Réunion; synthèse";45;"Note ""importante"""');
  });

  it("produit des noms de fichiers et en-têtes HTTP stricts", () => {
    expect(safeCsvFilename('Rapport Temps — Été 2026"\r\n.csv')).toBe("rapport-temps-ete-2026-.csv");
    const headers = csvResponseHeaders("rapport-temps-Projet Alpha.csv");
    expect(headers["Content-Type"]).toBe("text/csv; charset=utf-8");
    expect(headers["Content-Disposition"]).toBe('attachment; filename="rapport-temps-projet-alpha.csv"');
    expect(headers["Cache-Control"]).toBe("private, no-store");
  });
});
