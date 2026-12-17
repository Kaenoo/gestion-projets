import { db } from "@/lib/db";
import { jsonError } from "@/lib/api-guard";
import { currentUser } from "@/lib/auth";
import { sameOrigin } from "@/lib/origin";
import { userCan } from "@/lib/permissions";
import { SAFE_INLINE_IMAGE_MIMES } from "@/lib/file-validation";
import { readAttachment, attachmentHeaders, deleteAttachmentFile } from "@/lib/attachment-storage";
import { emitProjectEvent } from "@/lib/events";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

type Ctx = { params: Promise<{ attachmentId: string }> };

/** Téléchargement/aperçu : authentification AVANT accès DB, puis RBAC sur le projet parent. */
export async function GET(req: Request, ctx: Ctx) {
  const user = await currentUser();
  if (!user) return jsonError(401, "Authentification requise");

  const { attachmentId } = await ctx.params;
  const attachment = await db.attachment.findUnique({
    where: { id: attachmentId },
    select: {
      storageKey: true,
      mimeType: true,
      fileName: true,
      task: { select: { projectId: true } },
    },
  });
  if (!attachment) return jsonError(404, "Pièce jointe introuvable");

  if (!(await userCan(user, attachment.task.projectId, "project.read"))) {
    return jsonError(403, "Accès refusé");
  }

  const bytes = await readAttachment(attachment.storageKey);
  if (!bytes) return jsonError(404, "Fichier introuvable");

  // Strictement limité aux images matricielles sûres (jamais SVG/HTML/XML/JS/PDF).
  const inline =
    SAFE_INLINE_IMAGE_MIMES.has(attachment.mimeType.toLowerCase()) &&
    new URL(req.url).searchParams.get("inline") === "1";
  return new Response(new Uint8Array(bytes), {
    headers: attachmentHeaders(attachment.mimeType, attachment.fileName, inline),
  });
}

/** Suppression d'une pièce jointe : CSRF + auth AVANT accès DB, puis nettoyage base et disque. */
export async function DELETE(req: Request, ctx: Ctx) {
  if (!sameOrigin(req)) {
    auditLog({
      event: "security.csrf_blocked",
      outcome: "blocked",
      ip: extractRequestIp(req),
      meta: { method: "DELETE", path: new URL(req.url).pathname },
    });
    return jsonError(403, "Origine refusée");
  }

  const user = await currentUser();
  if (!user) return jsonError(401, "Authentification requise");

  const { attachmentId } = await ctx.params;
  const attachment = await db.attachment.findUnique({
    where: { id: attachmentId },
    select: { taskId: true, storageKey: true, task: { select: { projectId: true, isTemplate: true } } },
  });
  if (!attachment) return jsonError(404, "Pièce jointe introuvable");

  const action = attachment.task.isTemplate ? "project.settings" : "task.update";
  if (!(await userCan(user, attachment.task.projectId, action))) {
    return jsonError(403, "Accès refusé");
  }

  await db.attachment.delete({ where: { id: attachmentId } });
  await deleteAttachmentFile(attachment.storageKey);
  emitProjectEvent(attachment.task.projectId, {
    type: "attachment.deleted",
    taskId: attachment.taskId,
    actorId: user.id,
    actorName: user.name,
  });
  return Response.json({ ok: true });
}
