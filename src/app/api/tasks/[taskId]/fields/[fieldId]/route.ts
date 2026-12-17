import { db } from "@/lib/db";
import { withTaskGuard } from "@/lib/task-guard";
import { jsonError } from "@/lib/api-guard";
import { emitProjectEvent } from "@/lib/events";
import { projectCollaboratorIds } from "@/lib/project-users";
import { extractFieldValue, validateCustomFieldValue } from "@/lib/custom-fields";
import { recordTaskActivity } from "@/lib/activity";

type Ctx = { params: Promise<{ taskId: string; fieldId: string }> };

export async function PUT(req: Request, ctx: Ctx) {
  const { taskId, fieldId } = await ctx.params;
  const g = await withTaskGuard(req, taskId, { write: true, action: "task.update" });
  if ("error" in g) return g.error;

  const [project, field, previous] = await Promise.all([
    db.project.findUnique({ where: { id: g.projectId }, select: { fieldsEnabled: true } }),
    db.customField.findFirst({ where: { id: fieldId, projectId: g.projectId } }),
    db.customFieldValue.findUnique({ where: { taskId_fieldId: { taskId, fieldId } } }),
  ]);
  if (!project?.fieldsEnabled) return jsonError(400, "Le module Champs personnalisés est désactivé");
  if (!field) return jsonError(404, "Champ personnalisé introuvable");

  const body = (await req.json().catch(() => null)) as { value?: unknown } | null;
  if (!body || !("value" in body)) return jsonError(400, "Valeur manquante");

  const collaborators = field.type === "USER" ? await projectCollaboratorIds(g.projectId) : undefined;
  const validated = validateCustomFieldValue(field, body.value, collaborators);
  if (!validated.ok) return jsonError(400, validated.error);

  const oldDisplay = extractFieldValue(field.type, previous);
  const newDisplay = validated.display;

  await db.$transaction(async (tx) => {
    if (validated.display === null) {
      await tx.customFieldValue.deleteMany({ where: { taskId, fieldId } });
    } else {
      await tx.customFieldValue.upsert({
        where: { taskId_fieldId: { taskId, fieldId } },
        create: { taskId, fieldId, ...validated.data },
        update: validated.data,
      });
    }
    if (String(oldDisplay ?? "") !== String(newDisplay ?? "")) {
      await recordTaskActivity(tx, {
        projectId: g.projectId,
        taskId,
        actorId: g.user.id,
        field: field.name,
        oldValue: oldDisplay,
        newValue: newDisplay,
      });
    }
  });

  emitProjectEvent(g.projectId, {
    type: "task.updated",
    taskId,
    actorId: g.user.id,
    actorName: g.user.name,
  });
  return Response.json({ ok: true });
}
