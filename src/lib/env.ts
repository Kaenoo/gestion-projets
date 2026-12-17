/**
 * Validation fail-fast des secrets critiques au démarrage en production (OWASP A02/A05).
 * Refuse les valeurs absentes, trop courtes ou issues d'un fichier d'exemple.
 */
import { auditLog } from "./audit-log";

export const MIN_ENCRYPTION_KEY_LENGTH = 32;

const FORBIDDEN_PLACEHOLDERS = [
  "changez-cette-cle-secrete-en-production",
  "changez_moi",
  "changez-moi",
  "changeme",
  "replace-me",
  "your-secret",
  "gestion-projets-local-secret",
  "gestion-projets-dev-only-key",
  "example",
  "secret-key",
  "default-secret",
];

export type SecretValidationResult =
  | { ok: true }
  | { ok: false; reasons: string[] };

export function isProductionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === "production" && env.NEXT_PHASE !== "phase-production-build";
}

/** Vérifie qu'une clé secrète est suffisamment longue, non triviale et non issue d'un exemple. */
export function validateEncryptionKeyValue(value: string | undefined): { ok: true } | { ok: false; reason: string } {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return { ok: false, reason: "APP_ENCRYPTION_KEY est absente" };
  }
  if (trimmed.length < MIN_ENCRYPTION_KEY_LENGTH) {
    return {
      ok: false,
      reason: `APP_ENCRYPTION_KEY est trop courte (${trimmed.length} caractères, minimum ${MIN_ENCRYPTION_KEY_LENGTH})`,
    };
  }
  const lower = trimmed.toLowerCase();
  for (const forbidden of FORBIDDEN_PLACEHOLDERS) {
    if (lower === forbidden || lower.includes(forbidden)) {
      return { ok: false, reason: "APP_ENCRYPTION_KEY utilise une valeur d'exemple interdite en production" };
    }
  }
  const uniqueChars = new Set(trimmed).size;
  if (uniqueChars < 8) {
    return { ok: false, reason: "APP_ENCRYPTION_KEY manque d'entropie (trop peu de caractères distincts)" };
  }
  return { ok: true };
}

/** Valide les variables d'environnement de sécurité en production. */
export function validateRuntimeSecrets(env: NodeJS.ProcessEnv = process.env): SecretValidationResult {
  if (!isProductionRuntime(env)) return { ok: true };

  const reasons: string[] = [];
  const keyCheck = validateEncryptionKeyValue(env.APP_ENCRYPTION_KEY);
  if (!keyCheck.ok) reasons.push(keyCheck.reason);

  if (!env.DATABASE_URL?.trim()) {
    reasons.push("DATABASE_URL est absente");
  }

  return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
}

/** Bloque le démarrage en production si un secret critique est invalide. */
export function assertRuntimeSecrets(env: NodeJS.ProcessEnv = process.env): void {
  const result = validateRuntimeSecrets(env);
  if (!result.ok) {
    auditLog({
      event: "security.startup_error",
      outcome: "blocked",
      level: "error",
      meta: { reasons: result.reasons },
    });
    throw new Error(
      `[SECURITY FATAL] Démarrage refusé en production : ${result.reasons.join(" ; ")}. ` +
        `Générez une clé robuste (ex: openssl rand -hex 32) et renseignez APP_ENCRYPTION_KEY dans .env.`,
    );
  }
}
