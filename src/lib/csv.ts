/**
 * Génération CSV sécurisée et compatible Excel français :
 * - Encodage UTF-8 avec BOM (\uFEFF)
 * - Séparateur point-virgule (;)
 * - Protection anti-injection de formules CSV (=, +, -, @, \t, \r)
 */

export const CSV_UTF8_BOM = "\uFEFF";
export const CSV_SEPARATOR = ";";

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export type CsvCellValue = string | number | boolean | null | undefined;

/**
 * Neutralise toute cellule pouvant être interprétée comme une formule par un tableur
 * et applique l'échappement RFC 4180 si nécessaire.
 */
export function sanitizeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }
  if (/[;"\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Construit un contenu CSV complet (UTF-8 BOM + séparateur `;` + fins de ligne CRLF). */
export function buildCsv(headers: string[], rows: CsvCellValue[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(sanitizeCsvCell).join(CSV_SEPARATOR));
  return `${CSV_UTF8_BOM}${lines.join("\r\n")}\r\n`;
}

/** Génère un nom de fichier sûr pour l'en-tête Content-Disposition. */
export function safeCsvFilename(base: string): string {
  const slug = base
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  const name = slug || "export";
  return name.endsWith(".csv") ? name : `${name}.csv`;
}

/** En-têtes HTTP stricts pour les téléchargements CSV sécurisés. */
export function csvResponseHeaders(filename: string): Record<string, string> {
  const safe = safeCsvFilename(filename);
  return {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${safe}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
}
