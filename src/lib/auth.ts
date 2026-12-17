import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { getAuthProvider } from "./auth-provider";
import {
  LOGIN_WINDOW_MINUTES,
  MAX_LOGIN_EMAIL_FAILURES,
  MAX_LOGIN_FAILURES,
  SESSION_COOKIE,
} from "./auth-constants";
import { auditLog } from "./audit-log";
import { RATE_LIMITS, rateLimiter } from "./rate-limit";

export { SESSION_COOKIE } from "./auth-constants";

async function clientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for");
  return (fwd?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown").slice(0, 128);
}

export type LoginResult =
  | { ok: true; userId: string }
  | { ok: false; reason: "invalid_credentials" }
  | { ok: false; reason: "rate_limited"; retryAfterSec: number };

/**
 * Connexion durcie : fenêtre glissante par IP + par e-mail avec verrouillage progressif,
 * filet persistant en base (LoginAttempt), rotation de session et journalisation d'audit JSON.
 */
export async function loginWithResult(
  email: string,
  password: string,
  explicitIp?: string,
): Promise<LoginResult> {
  const normalized = email.trim().toLowerCase();
  const ip = (explicitIp || (await clientIp())).slice(0, 128);
  const emailKey = `login:email:${normalized}`;
  const ipKey = `login:ip:${ip}`;

  // 1. Contrôle fenêtre glissante + verrouillage progressif en mémoire.
  const emailCheck = rateLimiter.check(emailKey, RATE_LIMITS.loginEmail);
  const ipCheck = rateLimiter.check(ipKey, RATE_LIMITS.loginIp);
  if (!emailCheck.allowed || !ipCheck.allowed) {
    const retryAfterSec = Math.max(emailCheck.retryAfterSec, ipCheck.retryAfterSec, 1);
    auditLog({
      event: "auth.rate_limited",
      outcome: "blocked",
      actorEmail: normalized || undefined,
      ip,
      meta: { endpoint: "login", retryAfterSec },
    });
    return { ok: false, reason: "rate_limited", retryAfterSec };
  }

  // 2. Filet persistant PostgreSQL (résiste aux redémarrages).
  const since = new Date(Date.now() - LOGIN_WINDOW_MINUTES * 60_000);
  const [byEmail, byIp] = await Promise.all([
    db.loginAttempt.count({ where: { email: normalized, success: false, createdAt: { gte: since } } }),
    db.loginAttempt.count({ where: { ip, success: false, createdAt: { gte: since } } }),
  ]);
  if (byEmail >= MAX_LOGIN_EMAIL_FAILURES || byIp >= MAX_LOGIN_FAILURES) {
    auditLog({
      event: "auth.rate_limited",
      outcome: "blocked",
      actorEmail: normalized || undefined,
      ip,
      meta: { endpoint: "login", source: "db_window" },
    });
    return { ok: false, reason: "rate_limited", retryAfterSec: 60 };
  }

  const provider = await getAuthProvider();
  const identity = await provider.authenticate({ email: normalized, password });
  await db.loginAttempt
    .create({ data: { email: normalized, ip, success: !!identity } })
    .catch(() => {});

  if (!identity) {
    const emailRec = rateLimiter.record(emailKey, RATE_LIMITS.loginEmail);
    const ipRec = rateLimiter.record(ipKey, RATE_LIMITS.loginIp);
    auditLog({
      event: "auth.login.failure",
      outcome: "failure",
      actorEmail: normalized || undefined,
      ip,
    });
    if (!emailRec.allowed || !ipRec.allowed) {
      const retryAfterSec = Math.max(emailRec.retryAfterSec, ipRec.retryAfterSec, 1);
      auditLog({
        event: "auth.rate_limited",
        outcome: "blocked",
        actorEmail: normalized || undefined,
        ip,
        meta: { endpoint: "login", retryAfterSec, triggeredOnFailure: true },
      });
      return { ok: false, reason: "rate_limited", retryAfterSec };
    }
    return { ok: false, reason: "invalid_credentials" };
  }

  // Connexion réussie : réinitialise le compteur d'échecs de l'adresse et effectue la rotation de session.
  rateLimiter.reset(emailKey);
  await provider.createSession(identity.userId);
  auditLog({
    event: "auth.login.success",
    outcome: "success",
    actorId: identity.userId,
    actorEmail: normalized,
    ip,
  });
  return { ok: true, userId: identity.userId };
}

/** Compatibilité : version booléenne historique pour la Server Action de connexion. */
export async function login(email: string, password: string): Promise<boolean> {
  const res = await loginWithResult(email, password);
  return res.ok;
}

export async function logout(): Promise<void> {
  const provider = await getAuthProvider();
  await provider.destroySession();
}

export async function currentUser() {
  const provider = await getAuthProvider();
  const userId = await provider.currentUserId();
  if (!userId) return null;
  const user = await db.user.findUnique({ where: { id: userId } });
  return user && !user.disabled ? user : null;
}

export async function requireUser() {
  return (await currentUser()) ?? redirect("/login");
}
