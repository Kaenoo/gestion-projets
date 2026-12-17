import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { encryptSecret } from "@/lib/crypto";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

export async function GET(req: Request) {
  const g = await withGuard(req, { admin: true });
  if ("error" in g) return g.error;
  const cfg = await db.smtpConfig.findUnique({ where: { id: 1 } });
  return Response.json({
    config: cfg
      ? {
          enabled: cfg.enabled,
          host: cfg.host,
          port: cfg.port,
          encryption: cfg.encryption,
          username: cfg.username ?? "",
          fromEmail: cfg.fromEmail,
          hasPassword: Boolean(cfg.passwordEnc),
        }
      : {
          enabled: false,
          host: "",
          port: 587,
          encryption: "STARTTLS",
          username: "",
          fromEmail: "",
          hasPassword: false,
        },
  });
}

const Schema = z.object({
  enabled: z.boolean(),
  host: z.string().trim().max(255),
  port: z.number().int().min(1).max(65535),
  encryption: z.enum(["NONE", "STARTTLS", "TLS"]),
  username: z.string().trim().max(255).optional().default(""),
  password: z.string().max(500).optional(),
  clearPassword: z.boolean().optional(),
  fromEmail: z
    .string()
    .trim()
    .max(255)
    .refine((v) => v === "" || (!/[\r\n]/.test(v) && z.string().email().safeParse(v).success), "Adresse expéditeur invalide")
    .optional()
    .default(""),
});

export async function PUT(req: Request) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;

  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Configuration SMTP invalide");
  if (body.data.enabled && !body.data.host) {
    return jsonError(400, "Renseignez l'hôte SMTP pour activer l'envoi");
  }

  const existing = await db.smtpConfig.findUnique({ where: { id: 1 }, select: { passwordEnc: true } });
  let passwordEnc = existing?.passwordEnc ?? null;
  if (body.data.clearPassword) {
    passwordEnc = null;
  } else if (body.data.password && body.data.password.length > 0) {
    passwordEnc = encryptSecret(body.data.password);
  }

  const secure = body.data.encryption === "TLS";
  await db.smtpConfig.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      enabled: body.data.enabled,
      host: body.data.host,
      port: body.data.port,
      secure,
      encryption: body.data.encryption,
      username: body.data.username || null,
      passwordEnc,
      fromEmail: body.data.fromEmail,
    },
    update: {
      enabled: body.data.enabled,
      host: body.data.host,
      port: body.data.port,
      secure,
      encryption: body.data.encryption,
      username: body.data.username || null,
      passwordEnc,
      fromEmail: body.data.fromEmail,
    },
  });
  auditLog({
    event: "smtp.config_updated",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    meta: {
      enabled: body.data.enabled,
      host: body.data.host,
      port: body.data.port,
      encryption: body.data.encryption,
      passwordChanged: Boolean(body.data.password || body.data.clearPassword),
    },
  });
  return Response.json({ ok: true });
}
