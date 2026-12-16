import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { SmtpForm } from "./SmtpForm";

export default async function SmtpPage() {
  const user = await requireAdmin();
  const cfg = await db.smtpConfig.findUnique({ where: { id: 1 } });

  return (
    <SmtpForm
      adminEmail={user.email}
      initial={
        cfg
          ? {
              enabled: cfg.enabled,
              host: cfg.host,
              port: cfg.port,
              encryption: cfg.encryption as "NONE" | "STARTTLS" | "TLS",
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
            }
      }
    />
  );
}
