import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "./db";
import { detectImageKind, imageExtension, IMAGE_MIME, isDeclaredImage, type ImageKind } from "./file-validation";

const AVATARS = path.join(process.cwd(), "uploads", "avatars");
const MAX_BYTES = 2 * 1024 * 1024;
const STORED_NAME = /^[a-f0-9-]+\.(png|jpg|webp|gif)$/;

export async function saveAvatar(userId: string, file: File): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!isDeclaredImage(file.type)) return { ok: false, reason: "Format non autorisé (PNG, JPEG, WebP, GIF)" };
  if (file.size <= 0 || file.size > MAX_BYTES) return { ok: false, reason: "Taille invalide (2 Mo maximum)" };

  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length <= 0 || bytes.length > MAX_BYTES) {
    return { ok: false, reason: "Taille invalide (2 Mo maximum)" };
  }
  const detected = detectImageKind(bytes);
  const declared = imageExtension(file.type);
  if (!detected || !declared || detected !== declared) {
    return { ok: false, reason: "Le contenu du fichier ne correspond pas à son type déclaré" };
  }

  await mkdir(AVATARS, { recursive: true });
  const name = `${randomUUID()}.${detected}`;
  await writeFile(path.join(AVATARS, name), bytes);

  const previous = await db.user.findUnique({ where: { id: userId }, select: { avatarPath: true } });
  await db.user.update({ where: { id: userId }, data: { avatarPath: `avatars/${name}` } });
  if (previous?.avatarPath?.startsWith("avatars/")) {
    const oldName = path.basename(previous.avatarPath);
    if (STORED_NAME.test(oldName) && oldName !== name) {
      await unlink(path.join(AVATARS, oldName)).catch(() => {});
    }
  }
  return { ok: true };
}

export type AvatarFile = { bytes: Buffer; mime: string };

export async function readAvatar(userId: string): Promise<AvatarFile | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { avatarPath: true } });
  if (!user?.avatarPath) return null;
  const parts = user.avatarPath.split("/");
  if (parts.length !== 2 || parts[0] !== "avatars" || !STORED_NAME.test(parts[1]!)) return null;

  const file = path.join(AVATARS, parts[1]!);
  if (!file.startsWith(AVATARS + path.sep)) return null;
  const bytes = await readFile(file).catch(() => null);
  if (!bytes) return null;

  const expected = parts[1]!.split(".")[1] as ImageKind;
  if (detectImageKind(bytes) !== expected) return null;
  return { bytes, mime: IMAGE_MIME[expected] };
}

export function avatarHeaders(mime: string): Record<string, string> {
  return {
    "Content-Type": mime,
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
}
