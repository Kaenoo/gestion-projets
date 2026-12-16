import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";

const Schema = z.object({
  name: z.string().trim().min(1).max(80),
});

export async function PATCH(req: Request) {
  const g = await withGuard(req, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Nom invalide (1 à 80 caractères)");
  await db.user.update({ where: { id: g.user.id }, data: { name: body.data.name } });
  return Response.json({ ok: true, name: body.data.name });
}
