import { db } from "./db";
import { jsonError, type ProjectAction } from "./api-guard";
import { currentUser } from "./auth";
import { sameOrigin } from "./origin";
import { userCan } from "./permissions";
import { auditLog, extractRequestIp } from "./audit-log";
import type { User } from "@prisma/client";

/**
 * Garde tâche : vérifie CSRF + authentification AVANT toute requête en base
 * (élimine tout oracle d'existence non authentifié), puis vérifie le RBAC projet.
 * Les mutations sur les modèles de tâche (`isTemplate: true`) exigent `project.settings`
 * sauf si `allowTemplate` est explicitement activé (ex. duplication/instanciation).
 */
export async function withTaskGuard(
  req: Request,
  taskId: string,
  opts: { write?: boolean; action?: ProjectAction; allowTemplate?: boolean } = {},
): Promise<{ error: Response } | { user: User; projectId: string; isTemplate: boolean }> {
  if (opts.write && !sameOrigin(req)) {
    auditLog({
      event: "security.csrf_blocked",
      outcome: "blocked",
      ip: extractRequestIp(req),
      meta: { method: req.method, path: new URL(req.url).pathname },
    });
    return { error: jsonError(403, "Origine refusée") };
  }

  const user = await currentUser();
  if (!user) return { error: jsonError(401, "Authentification requise") };

  const task = await db.task.findUnique({
    where: { id: taskId },
    select: { projectId: true, isTemplate: true },
  });
  if (!task) return { error: jsonError(404, "Tâche introuvable") };

  const requiredAction: ProjectAction =
    opts.write && task.isTemplate && !opts.allowTemplate
      ? "project.settings"
      : (opts.action ?? (opts.write ? "task.update" : "project.read"));

  if (!(await userCan(user, task.projectId, requiredAction))) {
    return { error: jsonError(403, "Accès refusé") };
  }

  return { user, projectId: task.projectId, isTemplate: task.isTemplate };
}
