import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { getInvitationStatus } from "@/lib/rbac";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");

const CreateSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(160),
  role: z.enum(["ADMIN", "USER"]).default("USER"),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});

export async function GET(req: Request) {
  const g = await withGuard(req, { admin: true });
  if ("error" in g) return g.error;
  const rows = await db.invitation.findMany({
    orderBy: { expiresAt: "desc" },
    select: { id: true, email: true, role: true, expiresAt: true, usedAt: true },
  });
  const now = new Date();
  const invitations = rows.map((inv) => ({
    ...inv,
    status: getInvitationStatus(inv, now),
  }));
  return Response.json({ invitations });
}

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const body = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const email = body.data.email;

  if (await db.user.findUnique({ where: { email }, select: { id: true } })) {
    return jsonError(409, "Un compte existe déjà avec cette adresse");
  }
  // Invalidation des liens précédents non utilisés pour la même adresse.
  await db.invitation.deleteMany({ where: { email, usedAt: null } });

  const token = randomBytes(32).toString("hex");
  const invitation = await db.invitation.create({
    data: {
      email,
      role: body.data.role,
      tokenHash: sha(token),
      expiresAt: new Date(Date.now() + body.data.expiresInDays * 864e5),
      createdById: g.user.id,
    },
    select: { id: true, email: true, role: true, expiresAt: true, usedAt: true },
  });
  auditLog({
    event: "user.invited",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "invitation",
    targetId: invitation.id,
    meta: { targetEmail: email, role: body.data.role, expiresInDays: body.data.expiresInDays },
  });
  return Response.json({
    ok: true,
    token,
    url: `/invitation/${token}`,
    id: invitation.id,
    invitation: { ...invitation, status: getInvitationStatus(invitation) },
  });
}

export async function DELETE(req: Request) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return jsonError(400, "id requis");
  await db.invitation.deleteMany({ where: { id } });
  return Response.json({ ok: true });
}
