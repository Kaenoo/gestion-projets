import nodemailer from "nodemailer";
import { db } from "./db";
import { decryptSecret } from "./crypto";

export type SmtpEncryption = "NONE" | "STARTTLS" | "TLS";

async function loadTransporter() {
  const cfg = await db.smtpConfig.findUnique({ where: { id: 1 } });
  if (!cfg || !cfg.enabled || !cfg.host) return null;

  const password = decryptSecret(cfg.passwordEnc);
  const secure = cfg.encryption === "TLS" || cfg.secure;
  const requireTLS = cfg.encryption === "STARTTLS";
  const ignoreTLS = cfg.encryption === "NONE";

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure,
    requireTLS,
    ignoreTLS,
    auth: cfg.username ? { user: cfg.username, pass: password ?? "" } : undefined,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });

  return {
    transporter,
    from: cfg.fromEmail || cfg.username || "noreply@gestion-projets.local",
  };
}

/**
 * Envoi asynchrone non bloquant.
 * Si le SMTP est désactivé ou non configuré, bascule silencieusement sans erreur.
 */
export async function sendSmtpEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<{ sent: boolean; reason?: string }> {
  try {
    const loaded = await loadTransporter();
    if (!loaded) return { sent: false, reason: "disabled" };
    await loaded.transporter.sendMail({
      from: loaded.from,
      to: input.to,
      subject: input.subject,
      text: input.text,
    });
    return { sent: true };
  } catch {
    return { sent: false, reason: "error" };
  }
}

/** Test explicite déclenché par un administrateur : renvoie le détail d'erreur éventuel. */
export async function sendTestSmtpEmail(to: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const cfg = await db.smtpConfig.findUnique({ where: { id: 1 } });
  if (!cfg || !cfg.host) return { ok: false, error: "Configuration SMTP incomplète" };
  const password = decryptSecret(cfg.passwordEnc);
  const secure = cfg.encryption === "TLS" || cfg.secure;
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure,
    requireTLS: cfg.encryption === "STARTTLS",
    ignoreTLS: cfg.encryption === "NONE",
    auth: cfg.username ? { user: cfg.username, pass: password ?? "" } : undefined,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });
  try {
    await transporter.sendMail({
      from: cfg.fromEmail || cfg.username || "noreply@gestion-projets.local",
      to,
      subject: "Test SMTP — Gestion de projets",
      text: "La configuration SMTP de votre instance Gestion de projets fonctionne correctement.",
    });
    return { ok: true };
  } catch (e) {
    if (process.env.NODE_ENV === "production") {
      const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
      if (code === "EAUTH") return { ok: false, error: "Authentification SMTP refusée" };
      if (code === "ETIMEDOUT" || code === "ESOCKET") return { ok: false, error: "Délai de connexion SMTP dépassé" };
      if (code === "ECONNREFUSED" || code === "ENOTFOUND") return { ok: false, error: "Serveur SMTP injoignable" };
      return { ok: false, error: "Échec de l'envoi SMTP (vérifiez la configuration et les logs serveur)" };
    }
    return { ok: false, error: e instanceof Error ? e.message : "Échec de l'envoi SMTP" };
  }
}
