import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { readAttachment, attachmentHeaders, deleteAttachmentFile } from "@/lib/attachment-storage";
import { bus } from "@/lib/bus";

type Ctx = { params: Promise<{ attachmentId: string }> };

/** Téléchargement/aperçu : l'autorisation est toujours vérifiée sur le projet parent. */
export async function GET(req: Request, ctx: Ctx) {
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

  const g = await withGuard(req, { projectId: attachment.task.projectId });
  if ("error" in g) return g.error;

  const bytes = await readAttachment(attachment.storageKey);
  if (!bytes) return jsonError(404, "Fichier introuvable");

  const inline = attachment.mimeType.startsWith("image/") && new URL(req.url).searchParams.get("inline") === "1";
  return new Response(new Uint8Array(bytes), { headers: attachmentHeaders(attachment.mimeType, attachment.fileName, inline) });
}

/** Suppression d'une pièce jointe : la base et le fichier sur le volume sont nettoyés. */
export async function DELETE(req: Request, ctx: Ctx) {
  const { attachmentId } = await ctx.params;
  const attachment = await db.attachment.findUnique({
    where: { id: attachmentId },
    select: { storageKey: true, task: { select: { projectId: true } } },
  });
  if (!attachment) return jsonError(404, "Pièce jointe introuvable");

  const g = await withGuard(req, {
    write: true,
    projectId: attachment.task.projectId,
    action: "task.update",
  });
  if ("error" in g) return g.error;

  await db.attachment.delete({ where: { id: attachmentId } });
  await deleteAttachmentFile(attachment.storageKey);
  bus.emit(attachment.task.projectId);
  return Response.json({ ok: true });
}
