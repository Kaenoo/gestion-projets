import { z } from "zod";
import { withGuard, jsonError } from "@/lib/api-guard";
import { getAuthProvider } from "@/lib/auth-provider";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { RATE_LIMITS, rateLimiter, rateLimitResponse } from "@/lib/rate-limit";

const Schema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(200),
});

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true });
  if ("error" in g) return g.error;

  const ip = extractRequestIp(req);
  const userLimit = rateLimiter.consume(`password:user:${g.user.id}`, RATE_LIMITS.passwordChange);
  const ipLimit = rateLimiter.consume(`password:ip:${ip}`, RATE_LIMITS.passwordChange);
  if (!userLimit.allowed || !ipLimit.allowed) {
    const retryAfterSec = Math.max(userLimit.retryAfterSec, ipLimit.retryAfterSec, 1);
    auditLog({
      event: "auth.rate_limited",
      outcome: "blocked",
      actorId: g.user.id,
      actorEmail: g.user.email,
      ip,
      meta: { endpoint: "/api/me/password", retryAfterSec },
    });
    return rateLimitResponse(retryAfterSec);
  }

  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides (8 caractères minimum)");
  const provider = await getAuthProvider();
  if (!(await provider.verifyPassword(g.user.id, body.data.currentPassword))) {
    auditLog({
      event: "auth.password.changed",
      outcome: "failure",
      actorId: g.user.id,
      actorEmail: g.user.email,
      ip,
    });
    return jsonError(400, "Mot de passe actuel incorrect");
  }
  await provider.setPassword(g.user.id, body.data.newPassword);
  await provider.destroyUserSessions(g.user.id);
  auditLog({
    event: "auth.password.changed",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip,
  });
  return Response.json({ ok: true });
}
