import type { GlobalRole, ProjectRole } from "@prisma/client";
import { resolveUserProjectRole } from "./rbac";

export type GlobalAction =
  | "admin.access"
  | "users.manage"
  | "spaces.manage"
  | "projects.create";

export type ProjectAction =
  | "project.read"
  | "project.settings"
  | "project.members"
  | "project.delete"
  | "task.create"
  | "task.update"
  | "task.delete"
  | "comment.write"
  | "file.write"
  | "time.write";

/** Matrice globale : seul ADMIN est autorisé sur l'administration. */
export function canGlobal(role: GlobalRole, action: GlobalAction): boolean {
  if (role === "ADMIN") return true;
  return action === "projects.create" && false;
}

/** Matrice projet : Lecteur = lecture seule, Membre = écriture, Chef = pilotage. */
export function canProject(role: ProjectRole | null, action: ProjectAction): boolean {
  if (!role) return false;
  switch (action) {
    case "project.read":
      return true;
    case "task.create":
    case "task.update":
    case "comment.write":
    case "file.write":
    case "time.write":
      return role !== "VIEWER";
    case "project.settings":
    case "project.members":
      return role === "MANAGER";
    case "project.delete":
    case "task.delete":
      return role === "MANAGER";
    default:
      return false;
  }
}

/** Résolution effective multi-sources (ADMIN global = MANAGER projet). */
export async function effectiveProjectRole(userId: string, userGlobalRole: GlobalRole, projectId: string): Promise<ProjectRole | null> {
  return resolveUserProjectRole(userId, userGlobalRole, projectId);
}

export async function userCan(user: { id: string; role: GlobalRole }, projectId: string, action: ProjectAction): Promise<boolean> {
  return canProject(await effectiveProjectRole(user.id, user.role, projectId), action);
}
