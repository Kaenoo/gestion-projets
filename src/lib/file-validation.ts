export type ImageKind = "png" | "jpg" | "webp" | "gif";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const GIF87 = Array.from("GIF87a", (c) => c.charCodeAt(0));
const GIF89 = Array.from("GIF89a", (c) => c.charCodeAt(0));
const RIFF = Array.from("RIFF", (c) => c.charCodeAt(0));
const WEBP = Array.from("WEBP", (c) => c.charCodeAt(0));
const PDF = Array.from("%PDF-", (c) => c.charCodeAt(0));
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Extensions et types actifs strictement interdits (vecteurs XSS / exécution). */
const FORBIDDEN_EXTENSIONS = new Set([
  "svg",
  "svgz",
  "html",
  "htm",
  "xhtml",
  "xml",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "php",
  "sh",
  "bash",
  "exe",
  "dll",
  "bat",
  "cmd",
  "ps1",
  "swf",
]);

const FORBIDDEN_MIMES = new Set([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
  "text/xml",
  "application/xml",
  "text/javascript",
  "application/javascript",
  "application/x-javascript",
]);

/** Seules les images matricielles vérifiées peuvent être affichées en inline. */
export const SAFE_INLINE_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const IMAGE_ALLOWED_EXTENSIONS: Record<ImageKind, Set<string>> = {
  png: new Set(["png"]),
  jpg: new Set(["jpg", "jpeg"]),
  webp: new Set(["webp"]),
  gif: new Set(["gif"]),
};

function startsWith(bytes: Uint8Array, prefix: number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  return prefix.every((b, i) => bytes[offset + i] === b);
}

/** Détection par signature binaire : le Content-Type fourni par le client n'est jamais cru. */
export function detectImageKind(bytes: Uint8Array): ImageKind | null {
  if (startsWith(bytes, PNG)) return "png";
  if (startsWith(bytes, JPEG)) return "jpg";
  if (startsWith(bytes, GIF87) || startsWith(bytes, GIF89)) return "gif";
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return "webp";
  return null;
}

export const IMAGE_MIME: Record<ImageKind, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export function isDeclaredImage(mime: string): boolean {
  return mime === "image/png" || mime === "image/jpeg" || mime === "image/webp" || mime === "image/gif";
}

export function imageExtension(mime: string): ImageKind | null {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default:
      return null;
  }
}

export type FileCategory = "image" | "pdf" | "zip-office" | "ole-office";

const OFFICE_MIME: Record<string, { category: "zip-office" | "ole-office"; ext: string }> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { category: "zip-office", ext: "docx" },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { category: "zip-office", ext: "xlsx" },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { category: "zip-office", ext: "pptx" },
  "application/msword": { category: "ole-office", ext: "doc" },
  "application/vnd.ms-excel": { category: "ole-office", ext: "xls" },
  "application/vnd.ms-powerpoint": { category: "ole-office", ext: "ppt" },
};

export type ValidatedFile = {
  category: FileCategory;
  mime: string;
  ext: string;
  previewable: boolean;
};

/**
 * Valide une pièce jointe : la signature binaire doit correspondre au type déclaré
 * ET à l'extension du nom d'origine. Les fichiers actifs (SVG/HTML/XML/JS) sont toujours refusés.
 */
export function validateAttachment(file: { name: string; type: string }, bytes: Uint8Array): ValidatedFile | null {
  const mime = file.type.trim().toLowerCase();
  const baseName = file.name.trim().toLowerCase();
  const dotIdx = baseName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? baseName.slice(dotIdx + 1) : "";

  if (!ext || FORBIDDEN_EXTENSIONS.has(ext) || FORBIDDEN_MIMES.has(mime)) {
    return null;
  }

  const imageExt = imageExtension(mime);
  if (imageExt) {
    if (!IMAGE_ALLOWED_EXTENSIONS[imageExt].has(ext)) return null;
    if (detectImageKind(bytes) !== imageExt) return null;
    return { category: "image", mime, ext: imageExt, previewable: true };
  }

  if (mime === "application/pdf" && ext === "pdf" && startsWith(bytes, PDF)) {
    return { category: "pdf", mime, ext: "pdf", previewable: true };
  }

  const office = OFFICE_MIME[mime];
  if (office && office.ext === ext) {
    const signature = office.category === "zip-office" ? ZIP : OLE;
    if (!startsWith(bytes, signature)) return null;
    return { category: office.category, mime, ext: office.ext, previewable: false };
  }
  return null;
}

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
