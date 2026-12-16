import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/api-guard";
import { getAuthProvider } from "@/lib/auth-provider";

type Ctx = { params: Promise<{ token: string }> };
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

const AcceptSchema = z.object({
  name: z.string().trim().min(1).max(80),
  password: z.string().min(8).max(200),
});

export async function GET(_: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  const invitation = await db.invitation.findUnique({ where: { tokenHash: sha(token) } });
  if (!invitation || invitation.usedAt || invitation.expiresAt <= new Date()) return jsonError(404, "Lien invalide ou expiré");
  return Response.json({ email: invitation.email });
}

export async function POST(req: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  const body = AcceptSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides (8 caractères minimum)");

  const invitation = await db.invitation.findUnique({ where: { tokenHash: sha(token) } });
  if (!invitation || invitation.usedAt || invitation.expiresAt <= new Date()) return jsonError(404, "Lien invalide ou expiré");
  if (await db.user.findUnique({ where: { email: invitation.email }, select: { id: true } })) {
    return jsonError(409, "Un compte existe déjà avec cette adresse");
  }

  const provider = await getAuthProvider();
  const passwordHash = await provider.hashPassword(body.data.password);
  const user = await db.$transaction(async (tx) => {
    // Usage unique : la mise à jour conditionnelle échoue si le lien vient d'être utilisé.
    const claimed = await tx.invitation.updateMany({
      where: { id: invitation.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw new Error("INVITATION_ALREADY_USED");
    return tx.user.create({
      data: {
        email: invitation.email,
        name: body.data.name,
        role: invitation.role,
        authProvider: provider.id,
        passwordHash,
      },
      select: { id: true },
    });
  }, { isolationLevel: "Serializable" }).catch((e: unknown) => {
    if (e instanceof Error && e.message === "INVITATION_ALREADY_USED") {
      return null;
    }
    throw e;
  });
  if (!user) {
    return jsonError(409, "Lien déjà utilisé");
  }
  // Ajout à l'espace général sans écraser les membres existants.
  const space = await db.space.findFirst({ where: { name: "Général" }, select: { id: true } });
  if (space) {
    await db.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: space.id, userId: user.id } },
      create: { spaceId: space.id, userId: user.id, role: "MEMBER" },
      update: {},
    });
  }
  return Response.json({ ok: true });
}
