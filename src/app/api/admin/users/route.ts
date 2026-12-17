import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { getAuthProvider } from "@/lib/auth-provider";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

const CreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email().max(160),
  password: z.string().min(8).max(200),
  role: z.enum(["ADMIN", "USER"]).default("USER"),
});

export async function GET(req: Request) {
  const g = await withGuard(req, { admin: true });
  if ("error" in g) return g.error;
  const users = await db.user.findMany({
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true, name: true, role: true, disabled: true, avatarPath: true, createdAt: true },
  });
  return Response.json({ users });
}

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const body = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides (8 caractères minimum pour le mot de passe)");

  const email = body.data.email;
  if (await db.user.findUnique({ where: { email }, select: { id: true } })) {
    return jsonError(409, "Cette adresse e-mail est déjà utilisée");
  }

  const provider = await getAuthProvider();
  const passwordHash = await provider.hashPassword(body.data.password);
  const user = await db.user.create({
    data: { email, name: body.data.name, role: body.data.role, authProvider: provider.id, passwordHash },
    select: { id: true },
  });
  auditLog({
    event: "user.created",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "user",
    targetId: user.id,
    meta: { targetEmail: email, role: body.data.role },
  });
  return Response.json({ ok: true, id: user.id });
}
