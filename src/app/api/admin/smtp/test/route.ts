import { z } from "zod";
import { withGuard, jsonError } from "@/lib/api-guard";
import { sendTestSmtpEmail } from "@/lib/smtp";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { RATE_LIMITS, rateLimiter, rateLimitResponse } from "@/lib/rate-limit";

const Schema = z.object({ to: z.string().email().optional() });

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;

  const ip = extractRequestIp(req);
  const userLimit = rateLimiter.consume(`smtp-test:user:${g.user.id}`, RATE_LIMITS.smtpTest);
  const ipLimit = rateLimiter.consume(`smtp-test:ip:${ip}`, RATE_LIMITS.smtpTest);
  if (!userLimit.allowed || !ipLimit.allowed) {
    const retryAfterSec = Math.max(userLimit.retryAfterSec, ipLimit.retryAfterSec, 1);
    auditLog({
      event: "auth.rate_limited",
      outcome: "blocked",
      actorId: g.user.id,
      actorEmail: g.user.email,
      ip,
      meta: { endpoint: "/api/admin/smtp/test", retryAfterSec },
    });
    return rateLimitResponse(retryAfterSec);
  }

  const raw = await req.json().catch(() => ({}));
  const body = Schema.safeParse(raw ?? {});
  if (!body.success) return jsonError(400, "Adresse e-mail invalide");

  const to = body.data.to ?? g.user.email;
  const result = await sendTestSmtpEmail(to);
  auditLog({
    event: "smtp.test_sent",
    outcome: result.ok ? "success" : "failure",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip,
    meta: { recipient: to },
  });
  if (!result.ok) return jsonError(400, result.error);
  return Response.json({ ok: true, to });
}
