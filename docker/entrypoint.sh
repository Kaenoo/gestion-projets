#!/bin/sh
set -e

# Validation fail-fast des secrets critiques avant migrations et démarrage serveur.
if [ "${NODE_ENV:-production}" = "production" ]; then
  node --input-type=module -e '
    const key = (process.env.APP_ENCRYPTION_KEY || "").trim();
    const forbidden = [
      "changez-cette-cle-secrete-en-production",
      "changez_moi",
      "changez-moi",
      "changeme",
      "replace-me",
      "your-secret",
      "gestion-projets-local-secret",
      "example",
      "secret-key",
      "default-secret"
    ];
    const reasons = [];
    if (!key) reasons.push("APP_ENCRYPTION_KEY est absente");
    else if (key.length < 32) reasons.push("APP_ENCRYPTION_KEY trop courte (minimum 32 caractères)");
    else if (forbidden.some((f) => key.toLowerCase().includes(f))) reasons.push("APP_ENCRYPTION_KEY utilise une valeur d exemple interdite");
    else if (new Set(key).size < 8) reasons.push("APP_ENCRYPTION_KEY manque d entropie");
    if (!process.env.DATABASE_URL) reasons.push("DATABASE_URL est absente");
    if (reasons.length) {
      console.log(JSON.stringify({ ts: new Date().toISOString(), level: "error", channel: "security_audit", event: "security.startup_error", outcome: "blocked", meta: { reasons } }));
      console.error("[SECURITY FATAL] Démarrage refusé :", reasons.join(" ; "));
      process.exit(1);
    }
  '
fi

prisma migrate deploy
node prisma/seed.mjs

# Purge des sessions expirées au démarrage (meilleur effort).
node --input-type=module -e "import { PrismaClient } from '@prisma/client'; const db=new PrismaClient(); await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(()=>{}); await db.\$disconnect();" || true

exec node server.js
