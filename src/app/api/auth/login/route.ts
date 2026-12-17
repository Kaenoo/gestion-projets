import { z } from "zod";
import { loginWithResult } from "@/lib/auth";
import { jsonError } from "@/lib/api-guard";
import { sameOrigin } from "@/lib/origin";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { rateLimitResponse } from "@/lib/rate-limit";

const LoginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(200),
});

/** Route API d'authentification avec CSRF, rate-limiting glissant (429) et audit JSON. */
export async function POST(req: Request) {
  const ip = extractRequestIp(req);
  if (!sameOrigin(req)) {
    auditLog({
      event: "security.csrf_blocked",
      outcome: "blocked",
      ip,
      meta: { path: "/api/auth/login" },
    });
    return jsonError(403, "Origine refusée");
  }

  let raw: unknown = null;
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    raw = await req.json().catch(() => null);
  } else if (ct.includes("multipart/form-data") || ct.includes("application/x-www-form-urlencoded")) {
    const fd = await req.formData().catch(() => null);
    if (fd) raw = { email: String(fd.get("email") ?? ""), password: String(fd.get("password") ?? "") };
  }

  const parsed = LoginSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(400, "Adresse e-mail ou mot de passe invalide");
  }

  const res = await loginWithResult(parsed.data.email, parsed.data.password, ip);
  if (!res.ok) {
    if (res.reason === "rate_limited") {
      return rateLimitResponse(res.retryAfterSec);
    }
    return jsonError(401, "E-mail ou mot de passe incorrect");
  }

  return Response.json({ ok: true });
}
