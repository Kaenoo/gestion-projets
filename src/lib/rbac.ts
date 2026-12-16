import type { GlobalRole, ProjectRole, User } from "@prisma/client";
import { db } from "./db";

export const ROLE_LEVEL: Record<ProjectRole, number> = { VIEWER: 1, MEMBER: 2, MANAGER: 3 };

export function hasRoleLevel(role: ProjectRole, min: ProjectRole): boolean {
  return ROLE_LEVEL[role] >= ROLE_LEVEL[min];
}

export function maxProjectRole(roles: (ProjectRole | null | undefined)[]): ProjectRole | null {
  let best: ProjectRole | null = null;
  for (const r of roles) {
    if (!r) continue;
    if (!best || ROLE_LEVEL[r] > ROLE_LEVEL[best]) best = r;
  }
  return best;
}

/** Calcule le rôle effectif d'un utilisateur sur un projet (règle métier pure multi-sources). */
export function resolveProjectRole(input: {
  globalRole: GlobalRole;
  projectMemberRole: ProjectRole | null;
  spaceMemberRole: ProjectRole | null;
  projectGroupRoles?: ProjectRole[];
  spaceGroupRoles?: ProjectRole[];
  visibility: "PUBLIC_INTERNAL" | "PRIVATE";
}): ProjectRole | null {
  if (input.globalRole === "ADMIN") return "MANAGER";
  const best = maxProjectRole([
    input.projectMemberRole,
    input.spaceMemberRole,
    ...(input.projectGroupRoles ?? []),
    ...(input.spaceGroupRoles ?? []),
  ]);
  if (best) return best;
  if (input.visibility === "PUBLIC_INTERNAL") return "VIEWER";
  return null;
}

export async function resolveUserProjectRole(
  userId: string,
  globalRole: GlobalRole,
  projectId: string,
): Promise<ProjectRole | null> {
  const p = await db.project.findUnique({
    where: { id: projectId },
    select: {
      visibility: true,
      members: { where: { userId }, select: { role: true } },
      groupMembers: {
        where: { group: { members: { some: { userId } } } },
        select: { role: true },
      },
      space: {
        select: {
          members: { where: { userId }, select: { role: true } },
          groupMembers: {
            where: { group: { members: { some: { userId } } } },
            select: { role: true },
          },
        },
      },
    },
  });
  if (!p) return null;
  return resolveProjectRole({
    globalRole,
    projectMemberRole: p.members[0]?.role ?? null,
    spaceMemberRole: p.space.members[0]?.role ?? null,
    projectGroupRoles: p.groupMembers.map((g) => g.role),
    spaceGroupRoles: p.space.groupMembers.map((g) => g.role),
    visibility: p.visibility,
  });
}

export async function projectRole(user: Pick<User, "id" | "role">, projectId: string): Promise<ProjectRole | null> {
  return resolveUserProjectRole(user.id, user.role, projectId);
}

export async function can(user: Pick<User, "id" | "role">, projectId: string, min: ProjectRole): Promise<boolean> {
  const role = await projectRole(user, projectId);
  return role !== null && hasRoleLevel(role, min);
}

/**
 * Compte les utilisateurs actifs détenant le rôle MANAGER sur un projet
 * (direct, groupe projet, espace parent ou groupe espace), avec exclusion optionnelle
 * pour simuler une suppression ou rétrogradation avant validation.
 */
export async function countActiveProjectManagers(
  projectId: string,
  exclude?: { directUserId?: string; projectGroupId?: string },
): Promise<number> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      members: {
        where: { role: "MANAGER", user: { disabled: false } },
        select: { userId: true },
      },
      groupMembers: {
        where: { role: "MANAGER" },
        select: {
          groupId: true,
          group: { select: { members: { where: { user: { disabled: false } }, select: { userId: true } } } },
        },
      },
      space: {
        select: {
          members: {
            where: { role: "MANAGER", user: { disabled: false } },
            select: { userId: true },
          },
          groupMembers: {
            where: { role: "MANAGER" },
            select: {
              groupId: true,
              group: { select: { members: { where: { user: { disabled: false } }, select: { userId: true } } } },
            },
          },
        },
      },
    },
  });
  if (!project) return 0;

  const managerIds = new Set<string>();
  for (const m of project.members) {
    if (exclude?.directUserId && m.userId === exclude.directUserId) continue;
    managerIds.add(m.userId);
  }
  for (const gm of project.groupMembers) {
    if (exclude?.projectGroupId && gm.groupId === exclude.projectGroupId) continue;
    for (const u of gm.group.members) managerIds.add(u.userId);
  }
  for (const sm of project.space.members) managerIds.add(sm.userId);
  for (const sgm of project.space.groupMembers) {
    for (const u of sgm.group.members) managerIds.add(u.userId);
  }
  return managerIds.size;
}

/**
 * Compte les utilisateurs actifs détenant le rôle MANAGER sur un espace
 * (direct ou via groupe espace), avec exclusion optionnelle.
 */
export async function countActiveSpaceManagers(
  spaceId: string,
  exclude?: { directUserId?: string; spaceGroupId?: string },
): Promise<number> {
  const space = await db.space.findUnique({
    where: { id: spaceId },
    select: {
      members: {
        where: { role: "MANAGER", user: { disabled: false } },
        select: { userId: true },
      },
      groupMembers: {
        where: { role: "MANAGER" },
        select: {
          groupId: true,
          group: { select: { members: { where: { user: { disabled: false } }, select: { userId: true } } } },
        },
      },
    },
  });
  if (!space) return 0;

  const managerIds = new Set<string>();
  for (const m of space.members) {
    if (exclude?.directUserId && m.userId === exclude.directUserId) continue;
    managerIds.add(m.userId);
  }
  for (const gm of space.groupMembers) {
    if (exclude?.spaceGroupId && gm.groupId === exclude.spaceGroupId) continue;
    for (const u of gm.group.members) managerIds.add(u.userId);
  }
  return managerIds.size;
}

export type InvitationStatus = "USED" | "EXPIRED" | "PENDING";

/** Calcule le statut fiable d'une invitation (Expirée si expiresAt < now et non utilisée). */
export function getInvitationStatus(
  inv: { usedAt: Date | string | null; expiresAt: Date | string },
  now: Date = new Date(),
): InvitationStatus {
  if (inv.usedAt) return "USED";
  const exp = typeof inv.expiresAt === "string" ? new Date(inv.expiresAt) : inv.expiresAt;
  if (exp.getTime() < now.getTime()) return "EXPIRED";
  return "PENDING";
}
