import type { ProjectRole } from "@prisma/client";
import { db } from "./db";
import { resolveProjectRole } from "./rbac";

/** Identifiants des utilisateurs actifs ayant un rôle effectif sur le projet (direct, groupes, espace). */
export async function projectCollaboratorIds(projectId: string): Promise<Set<string>> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      visibility: true,
      members: { select: { userId: true, role: true } },
      groupMembers: {
        select: {
          role: true,
          group: { select: { members: { select: { userId: true } } } },
        },
      },
      space: {
        select: {
          members: { select: { userId: true, role: true } },
          groupMembers: {
            select: {
              role: true,
              group: { select: { members: { select: { userId: true } } } },
            },
          },
        },
      },
    },
  });
  if (!project) return new Set();

  const projectRoles = new Map(project.members.map((m) => [m.userId, m.role]));
  const spaceRoles = new Map(project.space.members.map((m) => [m.userId, m.role]));
  const projectGroupRoles = new Map<string, ProjectRole[]>();
  for (const gm of project.groupMembers) {
    for (const u of gm.group.members) {
      const list = projectGroupRoles.get(u.userId) ?? [];
      list.push(gm.role);
      projectGroupRoles.set(u.userId, list);
    }
  }
  const spaceGroupRoles = new Map<string, ProjectRole[]>();
  for (const sgm of project.space.groupMembers) {
    for (const u of sgm.group.members) {
      const list = spaceGroupRoles.get(u.userId) ?? [];
      list.push(sgm.role);
      spaceGroupRoles.set(u.userId, list);
    }
  }

  const users = await db.user.findMany({
    where: { disabled: false },
    select: { id: true, role: true },
  });

  const ids = new Set<string>();
  for (const user of users) {
    const role = resolveProjectRole({
      globalRole: user.role,
      projectMemberRole: projectRoles.get(user.id) ?? null,
      spaceMemberRole: spaceRoles.get(user.id) ?? null,
      projectGroupRoles: projectGroupRoles.get(user.id),
      spaceGroupRoles: spaceGroupRoles.get(user.id),
      visibility: project.visibility,
    });
    if (role) ids.add(user.id);
  }
  return ids;
}

export async function isProjectCollaborator(projectId: string, userId: string): Promise<boolean> {
  return (await projectCollaboratorIds(projectId)).has(userId);
}
