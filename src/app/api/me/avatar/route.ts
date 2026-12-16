import { withGuard, jsonError } from "@/lib/api-guard";
import { avatarHeaders, readAvatar, saveAvatar } from "@/lib/avatar-storage";

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true });
  if ("error" in g) return g.error;

  const form = await req.formData().catch(() => null);
  const file = form?.get("avatar");
  if (!(file instanceof File)) return jsonError(400, "Fichier manquant");
  const result = await saveAvatar(g.user.id, file);
  if (!result.ok) return jsonError(400, result.reason);
  return Response.json({ ok: true });
}

export async function GET(req: Request) {
  const g = await withGuard(req, {});
  if ("error" in g) return g.error;
  const avatar = await readAvatar(g.user.id);
  if (!avatar) return jsonError(404, "Avatar introuvable");
  return new Response(new Uint8Array(avatar.bytes), { headers: avatarHeaders(avatar.mime) });
}
