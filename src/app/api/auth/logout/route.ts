import { logout } from "@/lib/auth";
import { sameOrigin } from "@/lib/origin";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Requête refusée" }, { status: 403 });
  await logout();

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
