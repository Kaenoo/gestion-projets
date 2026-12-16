import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { getInvitationStatus, resolveProjectRole } from "@/lib/rbac";
import { UsersManager } from "./UsersManager";

export default async function AdminUsersPage() {
  const me = await requireAdmin();
  const [users, invitations, projects, spaces] = await Promise.all([
    db.user.findMany({
      orderBy: [{ disabled: "asc" }, { name: "asc" }],
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        disabled: true,
        createdAt: true,
        groups: { select: { group: { select: { id: true, name: true } } }, orderBy: { group: { name: "asc" } } },
        spaces: { select: { spaceId: true, role: true } },
        projects: { select: { projectId: true, role: true } },
      },
    }),
    db.invitation.findMany({
      orderBy: { expiresAt: "desc" },
      select: { id: true, email: true, role: true, expiresAt: true, usedAt: true },
    }),
    db.project.findMany({
      select: {
        id: true,
        spaceId: true,
        visibility: true,
        groupMembers: { select: { groupId: true, role: true } },
      },
    }),
    db.space.findMany({
      select: {
        id: true,
        groupMembers: { select: { groupId: true, role: true } },
      },
    }),
  ]);

  const spaceGroupsBySpace = new Map(spaces.map((s) => [s.id, s.groupMembers]));
  const now = new Date();

  const userRows = users.map((u) => {
    const groupIds = new Set(u.groups.map((g) => g.group.id));
    const directProjects = new Map(u.projects.map((p) => [p.projectId, p.role]));
    const directSpaces = new Map(u.spaces.map((s) => [s.spaceId, s.role]));

    let projectCount = 0;
    for (const p of projects) {
      const role = resolveProjectRole({
        globalRole: u.role,
        projectMemberRole: directProjects.get(p.id) ?? null,
        spaceMemberRole: directSpaces.get(p.spaceId) ?? null,
        projectGroupRoles: p.groupMembers.filter((gm) => groupIds.has(gm.groupId)).map((gm) => gm.role),
        spaceGroupRoles: (spaceGroupsBySpace.get(p.spaceId) ?? [])
          .filter((sgm) => groupIds.has(sgm.groupId))
          .map((sgm) => sgm.role),
        visibility: p.visibility,
      });
      if (role) projectCount++;
    }

    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      disabled: u.disabled,
      groups: u.groups.map((g) => g.group),
      projectCount,
    };
  });

  const invitationRows = invitations.map((inv) => ({
    id: inv.id,
    email: inv.email,
    role: inv.role,
    expiresAt: inv.expiresAt.toISOString(),
    usedAt: inv.usedAt ? inv.usedAt.toISOString() : null,
    status: getInvitationStatus(inv, now),
  }));

  return (
    <UsersManager
      currentUserId={me.id}
      initialUsers={userRows}
      initialInvitations={invitationRows}
    />
  );
}
