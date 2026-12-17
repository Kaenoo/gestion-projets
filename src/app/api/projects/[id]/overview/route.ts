import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { computeMilestoneProgress, computeOverviewStats } from "@/lib/project-overview";
import { projectCollaboratorIds } from "@/lib/project-users";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id, action: "project.read" });
  if ("error" in g) return g.error;

  const project = await db.project.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      description: true,
      visibility: true,
      isTemplate: true,
      epicsEnabled: true,
      milestonesEnabled: true,
      timeEnabled: true,
      fieldsEnabled: true,
      depsEnabled: true,
      members: {
        include: {
          user: { select: { id: true, name: true, email: true, avatarPath: true, disabled: true } },
        },
      },
      groupMembers: {
        include: {
          group: {
            select: {
              id: true,
              name: true,
              members: {
                include: {
                  user: { select: { id: true, name: true, email: true, avatarPath: true, disabled: true } },
                },
              },
            },
          },
        },
        orderBy: { group: { name: "asc" } },
      },
      space: {
        select: {
          id: true,
          name: true,
          members: {
            where: { role: "MANAGER" },
            include: {
              user: { select: { id: true, name: true, email: true, avatarPath: true, disabled: true } },
            },
          },
          groupMembers: {
            where: { role: "MANAGER" },
            include: {
              group: {
                select: {
                  members: {
                    include: {
                      user: { select: { id: true, name: true, email: true, avatarPath: true, disabled: true } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      statuses: { select: { id: true, name: true, color: true, category: true } },
    },
  });

  if (!project) return jsonError(404, "Projet introuvable");

  const [tasks, epicsRaw, milestonesRaw, activities, timeEntries] = await Promise.all([
    db.task.findMany({
      where: { projectId: id, isTemplate: false, archivedAt: null },
      select: {
        id: true,
        isTemplate: true,
        archivedAt: true,
        dueDate: true,
        estimateMin: true,
        status: { select: { category: true } },
      },
    }),
    project.epicsEnabled
      ? db.epic.findMany({
          where: { projectId: id },
          orderBy: { title: "asc" },
          include: {
            tasks: {
              where: { isTemplate: false, archivedAt: null },
              select: {
                isTemplate: true,
                archivedAt: true,
                status: { select: { category: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
    project.milestonesEnabled
      ? db.milestone.findMany({
          where: { projectId: id },
          orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
          include: {
            tasks: {
              where: { isTemplate: false, archivedAt: null },
              select: {
                isTemplate: true,
                archivedAt: true,
                status: { select: { category: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
    db.activity.findMany({
      where: { projectId: id },
      orderBy: { createdAt: "desc" },
      take: 15,
      include: {
        actor: { select: { id: true, name: true } },
        task: { select: { id: true, number: true, title: true } },
      },
    }),
    project.timeEnabled
      ? db.timeEntry.findMany({
          where: { task: { projectId: id, isTemplate: false } },
          select: {
            minutes: true,
            userId: true,
            user: { select: { id: true, name: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const stats = computeOverviewStats(tasks);

  const epics = epicsRaw.map((e) => {
    const progress = computeMilestoneProgress(e.tasks);
    return {
      id: e.id,
      title: e.title,
      totalTasks: progress.totalTasks,
      completedTasks: progress.completedTasks,
      percent: progress.percent,
    };
  });

  const milestones = milestonesRaw.map((m) => {
    const progress = computeMilestoneProgress(m.tasks);
    return {
      id: m.id,
      title: m.title,
      description: m.description,
      dueDate: m.dueDate.toISOString(),
      status: m.status,
      color: m.color,
      totalTasks: progress.totalTasks,
      completedTasks: progress.completedTasks,
      percent: progress.percent,
    };
  });

  // Chefs de projet actifs (directs, via groupes projet, ou via managers de l'espace)
  const managerMap = new Map<string, { id: string; name: string; email: string; hasAvatar: boolean; source: string }>();
  for (const m of project.members) {
    if (m.role === "MANAGER" && !m.user.disabled) {
      managerMap.set(m.user.id, {
        id: m.user.id,
        name: m.user.name,
        email: m.user.email,
        hasAvatar: Boolean(m.user.avatarPath),
        source: "Direct",
      });
    }
  }
  for (const gm of project.groupMembers) {
    if (gm.role === "MANAGER") {
      for (const u of gm.group.members) {
        if (!u.user.disabled && !managerMap.has(u.user.id)) {
          managerMap.set(u.user.id, {
            id: u.user.id,
            name: u.user.name,
            email: u.user.email,
            hasAvatar: Boolean(u.user.avatarPath),
            source: gm.group.name,
          });
        }
      }
    }
  }
  for (const sm of project.space.members) {
    if (!sm.user.disabled && !managerMap.has(sm.user.id)) {
      managerMap.set(sm.user.id, {
        id: sm.user.id,
        name: sm.user.name,
        email: sm.user.email,
        hasAvatar: Boolean(sm.user.avatarPath),
        source: `Espace ${project.space.name}`,
      });
    }
  }
  for (const sgm of project.space.groupMembers) {
    for (const u of sgm.group.members) {
      if (!u.user.disabled && !managerMap.has(u.user.id)) {
        managerMap.set(u.user.id, {
          id: u.user.id,
          name: u.user.name,
          email: u.user.email,
          hasAvatar: Boolean(u.user.avatarPath),
          source: `Espace ${project.space.name}`,
        });
      }
    }
  }

  const managers = [...managerMap.values()].sort((a, b) => a.name.localeCompare(b.name, "fr"));

  const timeSummary = project.timeEnabled
    ? (() => {
        const totalEstimateMin = tasks.reduce((sum, t) => sum + (t.estimateMin ?? 0), 0);
        const totalLoggedMin = timeEntries.reduce((sum, e) => sum + e.minutes, 0);
        const byUserMap = new Map<string, { userId: string; name: string; loggedMin: number }>();
        for (const e of timeEntries) {
          const cur = byUserMap.get(e.userId);
          if (cur) cur.loggedMin += e.minutes;
          else byUserMap.set(e.userId, { userId: e.userId, name: e.user.name, loggedMin: e.minutes });
        }
        const byUser = [...byUserMap.values()].sort((a, b) => b.loggedMin - a.loggedMin || a.name.localeCompare(b.name, "fr"));
        return { totalEstimateMin, totalLoggedMin, byUser };
      })()
    : null;

  // Tables de résolution limitées aux collaborateurs du projet et aux acteurs référencés dans l'activité
  const collabIds = await projectCollaboratorIds(id);
  const referencedIds = new Set<string>(collabIds);
  for (const a of activities) {
    referencedIds.add(a.actorId);
    if (typeof a.oldValue === "string") referencedIds.add(a.oldValue);
    if (typeof a.newValue === "string") referencedIds.add(a.newValue);
  }
  const relevantUsers = referencedIds.size
    ? await db.user.findMany({ where: { id: { in: [...referencedIds] } }, select: { id: true, name: true } })
    : [];
  const userNames = Object.fromEntries(relevantUsers.map((u) => [u.id, u.name]));
  const statusNames = Object.fromEntries(project.statuses.map((s) => [s.id, s.name]));
  const milestoneNames = Object.fromEntries(milestonesRaw.map((m) => [m.id, m.title]));

  return Response.json({
    project: {
      id: project.id,
      name: project.name,
      description: project.description ?? "",
      visibility: project.visibility,
      isTemplate: project.isTemplate,
      spaceName: project.space.name,
      epicsEnabled: project.epicsEnabled,
      milestonesEnabled: project.milestonesEnabled,
      timeEnabled: project.timeEnabled,
      fieldsEnabled: project.fieldsEnabled,
      depsEnabled: project.depsEnabled,
    },
    stats,
    epics,
    milestones,
    recentActivities: activities.map((a) => ({
      id: a.id,
      field: a.field,
      oldValue: a.oldValue,
      newValue: a.newValue,
      createdAt: a.createdAt.toISOString(),
      actor: a.actor,
      task: a.task,
    })),
    activityContext: {
      users: userNames,
      statuses: statusNames,
      milestones: milestoneNames,
    },
    team: {
      managers,
      directMemberCount: project.members.filter((m) => !m.user.disabled).length,
      groupCount: project.groupMembers.length,
      groups: project.groupMembers.map((gm) => ({
        id: gm.group.id,
        name: gm.group.name,
        role: gm.role,
        memberCount: gm.group.members.filter((u) => !u.user.disabled).length,
      })),
    },
    timeSummary,
  });
}
