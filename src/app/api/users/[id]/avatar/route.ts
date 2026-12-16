import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { avatarHeaders, readAvatar, saveAvatar } from "@/lib/avatar-storage";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true });
  if ("error" in g) return g.error;
  const { id } = await ctx.params;
  if (id !== g.user.id && g.user.role !== "ADMIN") return jsonError(403, "Accès refusé");
  if (!(await db.user.findUnique({ where: { id }, select: { id: true } }))) return jsonError(404, "Utilisateur introuvable");

  const form = await req.formData().catch(() => null);
  const file = form?.get("avatar");
  if (!(file instanceof File)) return jsonError(400, "Fichier manquant");
  const result = await saveAvatar(id, file);
  if (!result.ok) return jsonError(400, result.reason);
  return Response.json({ ok: true });
}

export async function GET(req: Request, ctx: Ctx) {
  const g = await withGuard(req, {});
  if ("error" in g) return g.error;
  const { id } = await ctx.params;
  const avatar = await readAvatar(id);
  if (!avatar) return jsonError(404, "Avatar introuvable");
  return new Response(new Uint8Array(avatar.bytes), { headers: avatarHeaders(avatar.mime) });
}
