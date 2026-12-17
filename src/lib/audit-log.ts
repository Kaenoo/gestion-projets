/**
 * Journalisation d'audit sécurité structurée JSON (OWASP A09).
 * Écrit une ligne JSON par événement sur stdout (collectable par Docker / SIEM).
 * Garantit la rédaction récursive de tout secret (mot de passe, token, cookie, clé).
 */

export type AuditLevel = "info" | "warn" | "error";
export type AuditOutcome = "success" | "failure" | "blocked";

export type SecurityEventType =
  | "auth.login.success"
  | "auth.login.failure"
  | "auth.logout"
  | "auth.rate_limited"
  | "auth.password.changed"
  | "auth.password.reset"
  | "user.created"
  | "user.disabled"
  | "user.enabled"
  | "user.role_changed"
  | "user.invited"
  | "user.invitation_accepted"
  | "group.created"
  | "group.updated"
  | "group.deleted"
  | "group.member_changed"
  | "group.assignment_changed"
  | "project.member_changed"
  | "project.group_changed"
  | "space.member_changed"
  | "space.group_changed"
  | "smtp.config_updated"
  | "smtp.test_sent"
  | "project.deleted"
  | "tasks.bulk_deleted"
  | "export.csv"
  | "export.json"
  | "security.csrf_blocked"
  | "security.startup_error";

export type AuditLogInput = {
  event: SecurityEventType;
  outcome: AuditOutcome;
  level?: AuditLevel;
  actorId?: string | null;
  actorEmail?: string | null;
  ip?: string | null;
  targetType?: string;
  targetId?: string | null;
  meta?: Record<string, unknown>;
};

const SENSITIVE_KEY =
  /pass(word)?|token|cookie|secret|auth(orization)?|encrypt|key|hash|session|credential|bearer|private/i;

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (value === null || value === undefined) return value;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") {
    // Masque les jetons/cookies accidentellement transmis en valeur brute.
    if (/^(Bearer\s+|session=)/i.test(value)) return "[REDACTED]";
    return value.length > 256 ? `${value.slice(0, 256)}…` : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

/** Formate un événement d'audit en objet JSON sûr (sans données sensibles). */
export function buildAuditEntry(input: AuditLogInput): Record<string, unknown> {
  const level: AuditLevel =
    input.level ?? (input.outcome === "blocked" ? "warn" : input.outcome === "failure" ? "warn" : "info");

  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    channel: "security_audit",
    event: input.event,
    outcome: input.outcome,
  };
  if (input.actorId) entry.actorId = input.actorId;
  if (input.actorEmail) entry.actorEmail = input.actorEmail;
  if (input.ip) entry.ip = input.ip.slice(0, 128);
  if (input.targetType) entry.targetType = input.targetType;
  if (input.targetId) entry.targetId = input.targetId;
  if (input.meta && Object.keys(input.meta).length > 0) {
    entry.meta = sanitizeValue(input.meta);
  }
  return entry;
}

/** Émet un événement d'audit sécurité en JSON mono-ligne sur stdout. */
export function auditLog(input: AuditLogInput): void {
  const line = JSON.stringify(buildAuditEntry(input));
  try {
    process.stdout.write(`${line}\n`);
  } catch {
    // Ne jamais faire échouer une requête métier sur une erreur de sortie standard.
  }
}

/** Extrait l'adresse IP cliente depuis les en-têtes d'une requête HTTP. */
export function extractRequestIp(req?: Pick<Request, "headers"> | Headers | null): string {
  if (!req) return "unknown";
  const h = req instanceof Headers ? req : req.headers;
  const fwd = h.get("x-forwarded-for");
  const raw = fwd?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || "unknown";
  return raw.slice(0, 128);
}
