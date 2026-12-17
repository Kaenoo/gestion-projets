import { currentUser } from "./auth";
import { canGlobal, userCan, type ProjectAction } from "./permissions";
import { sameOrigin } from "./origin";
import { auditLog, extractRequestIp } from "./audit-log";

export type { GlobalAction, ProjectAction } from "./permissions";
export const jsonError = (status: number, error: string) => Response.json({ error }, { status });

/** Garde complète : origine + auth + RBAC (zero-trust côté serveur). */
export async function withGuard(
  req: Request,
  opts: { write?: boolean; projectId?: string; action?: ProjectAction; admin?: boolean },
) {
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
  if (opts.admin && !canGlobal(user.role, "admin.access")) return { error: jsonError(403, "Accès refusé") };
  if (opts.projectId) {
    const action = opts.action ?? "project.read";
    if (!(await userCan(user, opts.projectId, action))) return { error: jsonError(403, "Accès refusé") };
  }
  return { user };
}
