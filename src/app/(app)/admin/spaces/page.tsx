import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { SpacesManager } from "./SpacesManager";

export default async function AdminSpacesPage() {
  await requireAdmin();
  const [spaces, activeUsers, groups] = await Promise.all([
    db.space.findMany({
      orderBy: { name: "asc" },
      include: {
        projects: { orderBy: { name: "asc" }, select: { id: true, name: true, visibility: true } },
        members: {
          include: { user: { select: { id: true, name: true, email: true, disabled: true } } },
          orderBy: { user: { name: "asc" } },
        },
        groupMembers: {
          include: { group: { select: { id: true, name: true, _count: { select: { members: true } } } } },
          orderBy: { group: { name: "asc" } },
        },
      },
    }),
    db.user.findMany({
      where: { disabled: false },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true },
    }),
    db.group.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, _count: { select: { members: true } } },
    }),
  ]);

  return (
    <SpacesManager
      initialSpaces={spaces.map((s) => ({
        id: s.id,
        name: s.name,
        projects: s.projects,
        members: s.members.map((m) => ({ userId: m.userId, role: m.role, user: m.user })),
        groupMembers: s.groupMembers.map((gm) => ({
          groupId: gm.groupId,
          role: gm.role,
          group: { id: gm.group.id, name: gm.group.name, memberCount: gm.group._count.members },
        })),
      }))}
      activeUsers={activeUsers}
      allGroups={groups.map((g) => ({ id: g.id, name: g.name, memberCount: g._count.members }))}
    />
  );
}
