/**
 * Normalisation et assainissement défensif du Markdown (OWASP A03) :
 * - Supprime les balises HTML actives (<script>, <iframe>, <object>, <embed>, <svg>, <style>, <form>)
 * - Supprime les gestionnaires d'événements inline (onerror=, onclick=, etc.)
 * - Neutralise les schémas dangereux (javascript:, vbscript:, data:text/html) dans les liens Markdown
 * - Normalise les fins de ligne et espaces insécables avant comparaison.
 */

const DANGEROUS_PAIRED_TAGS = /<\s*(script|iframe|object|embed|svg|math|style|form)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const DANGEROUS_OPEN_TAGS = /<\s*\/?\s*(script|iframe|object|embed|svg|math|style|form|meta|link|base)\b[^>]*>/gi;
const EVENT_HANDLERS = /\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_MD_LINK = /\]\(\s*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:[^)]*\)/gi;
const DANGEROUS_HREF_ATTR = /\b(?:href|src|xlink:href)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html):[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html):[^']*')/gi;

/** Neutralise tout vecteur XSS brut dans une chaîne Markdown. */
export function sanitizeMarkdown(value: string): string {
  return value
    .replace(DANGEROUS_PAIRED_TAGS, "")
    .replace(DANGEROUS_OPEN_TAGS, "")
    .replace(EVENT_HANDLERS, "")
    .replace(DANGEROUS_MD_LINK, "](#)")
    .replace(DANGEROUS_HREF_ATTR, "");
}

export function normalizeMarkdown(value: string): string {
  return sanitizeMarkdown(value)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function sameMarkdown(a: string, b: string): boolean {
  return normalizeMarkdown(a) === normalizeMarkdown(b);
}
