import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ATTACHMENT_MAX_BYTES, SAFE_INLINE_IMAGE_MIMES, validateAttachment } from "./file-validation";

const ATTACHMENTS = path.join(process.cwd(), "uploads", "tasks");
const STORAGE_KEY = /^[0-9a-f-]{36}\.(png|jpg|webp|gif|pdf|docx|xlsx|pptx|doc|xls|ppt)$/;

export type StoredAttachment = {
  fileName: string;
  storageKey: string;
  mimeType: string;
  size: number;
  previewable: boolean;
};

export async function storeAttachment(
  file: File,
): Promise<{ ok: true; value: StoredAttachment } | { ok: false; reason: string }> {
  if (file.size <= 0 || file.size > ATTACHMENT_MAX_BYTES) {
    return { ok: false, reason: "Taille invalide (10 Mo maximum)" };
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length <= 0 || bytes.length > ATTACHMENT_MAX_BYTES) {
    return { ok: false, reason: "Taille invalide (10 Mo maximum)" };
  }
  const validated = validateAttachment({ name: file.name, type: file.type }, bytes);
  if (!validated) return { ok: false, reason: "Type ou signature de fichier non autorisé" };

  await mkdir(ATTACHMENTS, { recursive: true });
  const storageKey = `${randomUUID()}.${validated.ext}`;
  await writeFile(path.join(ATTACHMENTS, storageKey), bytes);

  return {
    ok: true,
    value: {
      fileName: path.basename(file.name).replace(/[\x00-\x1f\x7f]/g, "_").slice(0, 200),
      storageKey,
      mimeType: validated.mime,
      size: bytes.length,
      previewable: validated.previewable,
    },
  };
}

function safePath(storageKey: string): string | null {
  if (!STORAGE_KEY.test(storageKey)) return null;
  const file = path.join(ATTACHMENTS, storageKey);
  if (!file.startsWith(ATTACHMENTS + path.sep)) return null;
  return file;
}

export async function readAttachment(storageKey: string): Promise<Buffer | null> {
  const file = safePath(storageKey);
  if (!file) return null;
  return readFile(file).catch(() => null);
}

export async function deleteAttachmentFile(storageKey: string): Promise<void> {
  const file = safePath(storageKey);
  if (file) await unlink(file).catch(() => {});
}

/**
 * En-têtes stricts pour les pièces jointes :
 * - Force `attachment` pour tout fichier non image matricielle (bloque SVG/HTML/XML/JS/PDF inline)
 * - Nom ASCII sûr + encodage RFC 5987 UTF-8
 * - `X-Content-Type-Options: nosniff` + CSP sandbox
 */
export function attachmentHeaders(mime: string, fileName: string, inline: boolean): Record<string, string> {
  const allowInline = inline && SAFE_INLINE_IMAGE_MIMES.has(mime.toLowerCase());
  const cleanName = path.basename(fileName).replace(/[\x00-\x1f\x7f"\\]/g, "_").slice(0, 200) || "fichier";
  const asciiFallback = cleanName.replace(/[^\x20-\x7e]/g, "_") || "fichier";
  const encoded = encodeURIComponent(cleanName);
  return {
    "Content-Type": allowInline ? mime : mime || "application/octet-stream",
    "Content-Disposition": `${allowInline ? "inline" : "attachment"}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
}
