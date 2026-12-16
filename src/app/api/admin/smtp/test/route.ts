import { z } from "zod";
import { withGuard, jsonError } from "@/lib/api-guard";
import { sendTestSmtpEmail } from "@/lib/smtp";

const Schema = z.object({ to: z.string().email().optional() });

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;

  const raw = await req.json().catch(() => ({}));
  const body = Schema.safeParse(raw ?? {});
  if (!body.success) return jsonError(400, "Adresse e-mail invalide");

  const to = body.data.to ?? g.user.email;
  const result = await sendTestSmtpEmail(to);
  if (!result.ok) return jsonError(400, result.error);
  return Response.json({ ok: true, to });
}
