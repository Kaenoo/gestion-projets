import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/rbac";
import { byRank } from "@/lib/rank";

/** Tableau de bord personnel : uniquement les projets accessibles, hors archives. */
export async function GET() {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Authentification requise" }, { status: 401 });
  const projects = await db.project.findMany({ select: { id: true } });
  const allowed: string[] = [];
  const canWrite: Record<string, boolean> = {};
  for (const p of projects) {
    if (await can(user, p.id, "VIEWER")) {
      allowed.push(p.id);
      canWrite[p.id] = await can(user, p.id, "MEMBER");
    }
  }
  if (!allowed.length) return Response.json({ tasks: [], canWrite: {} });

  const tasks = await db.task.findMany({
    where: {
      projectId: { in: allowed },
      isTemplate: false,
      archivedAt: null,
      OR: [{ assignees: { some: { userId: user.id } } }, { ownerId: user.id }],
    },
    select: {
      id: true, number: true, title: true, projectId: true, statusId: true, rank: true,
      priority: true, dueDate: true, startDate: true, completedAt: true, archivedAt: true, ownerId: true,
      project: { select: { name: true } },
      status: { select: { name: true, color: true, category: true } },
      assignees: { select: { userId: true } },
      tags: { select: { id: true, name: true, color: true } },
    },
  });
  return Response.json({
    ownerId: user.id,
    canWrite,
    tasks: tasks.sort(byRank).map((t) => ({
      ...t,
      isOwner: t.ownerId === user.id,
      isAssigned: t.assignees.some((a) => a.userId === user.id),
    })),
  });
}
