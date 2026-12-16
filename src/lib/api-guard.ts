import { currentUser } from "./auth";
import { canGlobal, userCan, type ProjectAction } from "./permissions";
import { sameOrigin } from "./origin";

export type { GlobalAction, ProjectAction } from "./permissions";
export const jsonError = (status: number, error: string) => Response.json({ error }, { status });

/** Garde complète : auth + RBAC + origine pour les écritures. */
export async function withGuard(
  req: Request,
  opts: { write?: boolean; projectId?: string; action?: ProjectAction; admin?: boolean },
) {
  if (opts.write && !sameOrigin(req)) return { error: jsonError(403, "Origine refusée") };
  const user = await currentUser();
  if (!user) return { error: jsonError(401, "Authentification requise") };
  if (opts.admin && !canGlobal(user.role, "admin.access")) return { error: jsonError(403, "Accès refusé") };
  if (opts.projectId) {
    const action = opts.action ?? "project.read";
    if (!(await userCan(user, opts.projectId, action))) return { error: jsonError(403, "Accès refusé") };
  }
  return { user };
}
