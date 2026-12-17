import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { isProductionRuntime, validateEncryptionKeyValue } from "./env";

const PREFIX = "v1";

function deriveKey(secret?: string): Buffer {
  if (secret) {
    return createHash("sha256").update(`gestion-projets:smtp:${secret}`).digest();
  }
  if (isProductionRuntime()) {
    const check = validateEncryptionKeyValue(process.env.APP_ENCRYPTION_KEY);
    if (!check.ok) {
      throw new Error(`Clé de chiffrement invalide en production : ${check.reason}`);
    }
    return createHash("sha256").update(`gestion-projets:smtp:${process.env.APP_ENCRYPTION_KEY!.trim()}`).digest();
  }
  const material = process.env.APP_ENCRYPTION_KEY || process.env.POSTGRES_PASSWORD || "gestion-projets-dev-only-key";
  return createHash("sha256").update(`gestion-projets:smtp:${material}`).digest();
}

/** Chiffre un secret au repos avec AES-256-GCM (IV aléatoire 96 bits + tag d'authentification). */
export function encryptSecret(plaintext: string, secret?: string): string {
  const key = deriveKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Déchiffre un secret chiffré par `encryptSecret`. Retourne null en cas de format ou clé invalide. */
export function decryptSecret(payload: string | null | undefined, secret?: string): string | null {
  if (!payload) return null;
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== PREFIX) return null;
  if (![parts[1]!, parts[2]!, parts[3]!].every((p) => p.length % 4 === 0 && BASE64.test(p))) return null;
  try {
    const key = deriveKey(secret);
    const iv = Buffer.from(parts[1]!, "base64");
    const tag = Buffer.from(parts[2]!, "base64");
    const encrypted = Buffer.from(parts[3]!, "base64");
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
