import { db } from "@/lib/db";
import { withGuard } from "@/lib/api-guard";
import { byRank } from "@/lib/rank";

type Ctx = { params: Promise<{ id: string }> };

/** Jeu de données riche pour la vue Liste et la frise Gantt (lecture seule). */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id });
  if ("error" in g) return g.error;

  const archived = new URL(req.url).searchParams.get("archived") === "1";
  const [project, tasks] = await Promise.all([
    db.project.findUnique({
      where: { id },
      select: {
        epicsEnabled: true,
        milestonesEnabled: true,
        depsEnabled: true,
        timeEnabled: true,
        fieldsEnabled: true,
        fields: { orderBy: [{ position: "asc" }, { id: "asc" }] },
      },
    }),
    db.task.findMany({
      where: { projectId: id, isTemplate: false, ...(archived ? {} : { archivedAt: null }) },
      select: {
        id: true, number: true, title: true, statusId: true, rank: true,
        priority: true, startDate: true, dueDate: true, createdAt: true,
        ownerId: true, epicId: true, milestoneId: true, parentId: true, completedAt: true, archivedAt: true,
        estimateMin: true, isTemplate: true,
        assignees: { select: { userId: true } },
        tags: { select: { id: true, name: true, color: true } },
        epic: { select: { id: true, title: true } },
        milestone: { select: { id: true, title: true, dueDate: true, status: true, color: true } },
        status: { select: { id: true, name: true, color: true, category: true } },
        subtasks: { select: { id: true } },
        blocking: { select: { blockedId: true } },
        blockedBy: { select: { blockerId: true } },
        timeEntries: { select: { minutes: true } },
        fieldValues: true,
      },
    }),
  ]);

  return Response.json({
    project: {
      epicsEnabled: project?.epicsEnabled ?? false,
      milestonesEnabled: project?.milestonesEnabled ?? false,
      depsEnabled: project?.depsEnabled ?? false,
      timeEnabled: project?.timeEnabled ?? false,
      fieldsEnabled: project?.fieldsEnabled ?? false,
    },
    customFields: project?.fieldsEnabled ? (project.fields ?? []) : [],
    tasks: tasks.sort(byRank).map((t) => ({
      ...t,
      loggedMin: t.timeEntries.reduce((sum, e) => sum + e.minutes, 0),
    })),
  });
}
