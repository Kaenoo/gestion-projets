/**
 * Normalisation légère du Markdown avant comparaison : on évite ainsi des
 * sauvegardes et des entrées d'historique pour des différences purement
 * typographiques (fins de lignes Windows, espaces insécables, lignes vides).
 * Les retours forcés (deux espaces avant une fin de ligne) sont conservés.
 */
export function normalizeMarkdown(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function sameMarkdown(a: string, b: string): boolean {
  return normalizeMarkdown(a) === normalizeMarkdown(b);
}
