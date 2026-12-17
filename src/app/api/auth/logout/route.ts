import { currentUser, logout } from "@/lib/auth";
import { sameOrigin } from "@/lib/origin";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

export async function POST(req: Request) {
  const ip = extractRequestIp(req);
  if (!sameOrigin(req)) {
    auditLog({
      event: "security.csrf_blocked",
      outcome: "blocked",
      ip,
      meta: { path: "/api/auth/logout" },
    });
    return Response.json({ error: "Requête refusée" }, { status: 403 });
  }
  const user = await currentUser();
  await logout();
  if (user) {
    auditLog({
      event: "auth.logout",
      outcome: "success",
      actorId: user.id,
      actorEmail: user.email,
      ip,
    });
  }

  // Redirection relative résolue par le navigateur contre l'hôte réellement
  // utilisé (IP/nom LAN), jamais contre l'adresse de liaison 0.0.0.0 du serveur.
  const origin = req.headers.get("origin");
  let target = "/login";
  if (origin) {
    try {
      target = new URL("/login", origin).toString();
    } catch {
      target = "/login";
    }
  }
  return new Response(null, { status: 303, headers: { Location: target } });
}
