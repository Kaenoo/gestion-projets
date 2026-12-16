import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { GroupsManager } from "./GroupsManager";

export default async function AdminGroupsPage() {
  await requireAdmin();
  const [groups, activeUsers, spaces, projects] = await Promise.all([
    db.group.findMany({
      orderBy: { name: "asc" },
      include: {
        members: {
          include: { user: { select: { id: true, name: true, email: true, disabled: true } } },
          orderBy: { user: { name: "asc" } },
        },
        spaces: {
          include: { space: { select: { id: true, name: true } } },
          orderBy: { space: { name: "asc" } },
        },
        projects: {
          include: { project: { select: { id: true, name: true, space: { select: { name: true } } } } },
          orderBy: { project: { name: "asc" } },
        },
      },
    }),
    db.user.findMany({
      where: { disabled: false },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true },
    }),
    db.space.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.project.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, space: { select: { name: true } } },
    }),
  ]);

  return (
    <GroupsManager
      initialGroups={groups.map((g) => ({
        id: g.id,
        name: g.name,
        description: g.description,
        members: g.members.map((m) => m.user),
        spaces: g.spaces.map((s) => ({ spaceId: s.spaceId, spaceName: s.space.name, role: s.role })),
        projects: g.projects.map((p) => ({
          projectId: p.projectId,
          projectName: p.project.name,
          spaceName: p.project.space.name,
          role: p.role,
        })),
      }))}
      activeUsers={activeUsers}
      spaces={spaces}
      projects={projects.map((p) => ({ id: p.id, name: p.name, spaceName: p.space.name }))}
    />
  );
}
