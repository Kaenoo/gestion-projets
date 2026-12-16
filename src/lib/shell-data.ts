import { currentUser } from "./auth";
import { db } from "./db";
import { can } from "./rbac";

export type ShellProject = {
  id: string;
  name: string;
  spaceId: string;
  spaceName: string;
  visibility: "PUBLIC_INTERNAL" | "PRIVATE";
  isTemplate: boolean;
  activeTasks: number;
  statuses: { id: string; name: string }[];
};

export type ShellSpace = {
  id: string;
  name: string;
  projects: { id: string; name: string }[];
};

/** Données du shell : uniquement les espaces et projets accessibles. */
export async function shellData() {
  const user = await currentUser();
  if (!user) return null;

  const spaces = await db.space.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      projects: {
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          visibility: true,
          isTemplate: true,
          statuses: { orderBy: { position: "asc" }, select: { id: true, name: true } },
          _count: { select: { tasks: { where: { isTemplate: false, archivedAt: null, completedAt: null } } } },
        },
      },
    },
  });

  const projects: ShellProject[] = [];
  for (const space of spaces) {
    for (const project of space.projects) {
      if (await can(user, project.id, "VIEWER")) {
        projects.push({
          id: project.id,
          name: project.name,
          spaceId: space.id,
          spaceName: space.name,
          visibility: project.visibility,
          isTemplate: project.isTemplate,
          activeTasks: project._count.tasks,
          statuses: project.statuses,
        });
      }
    }
  }

  const projectIds = new Set(projects.map((p) => p.id));
  const visibleSpaces: ShellSpace[] = spaces
    .map((s) => ({
      id: s.id,
      name: s.name,
      projects: s.projects
        .filter((p) => projectIds.has(p.id))
        .map((p) => ({ id: p.id, name: p.name })),
    }))
    .filter((s) => s.projects.length > 0);

  const allSpaces = spaces.map((s) => ({ id: s.id, name: s.name }));

  return {
    user: { id: user.id, name: user.name, email: user.email, role: user.role, hasAvatar: Boolean(user.avatarPath) },
    spaces: visibleSpaces,
    allSpaces,
    projects,
  };
}
