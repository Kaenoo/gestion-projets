import { z } from "zod";
import { withGuard, jsonError } from "@/lib/api-guard";
import { getAuthProvider } from "@/lib/auth-provider";

const Schema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(200),
});

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides (8 caractères minimum)");
  const provider = await getAuthProvider();
  if (!(await provider.verifyPassword(g.user.id, body.data.currentPassword))) {
    return jsonError(400, "Mot de passe actuel incorrect");
  }
  await provider.setPassword(g.user.id, body.data.newPassword);
  await provider.destroyUserSessions(g.user.id);
  return Response.json({ ok: true });
}
