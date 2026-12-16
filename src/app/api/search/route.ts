import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/rbac";

/** Recherche globale : ne renvoie que les projets et tâches accessibles à l'utilisateur. */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Authentification requise" }, { status: 401 });
  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return Response.json({ projects: [], tasks: [] });

  const projects = await db.project.findMany({
    where: { name: { contains: q, mode: "insensitive" } },
    select: { id: true, name: true },
    take: 20,
  });
  const allowedProjects = [];
  for (const p of projects) if (await can(user, p.id, "VIEWER")) allowedProjects.push(p);

  const candidates = await db.task.findMany({
    where: { isTemplate: false, archivedAt: null, OR: [
      { title: { contains: q, mode: "insensitive" } },
      ...(/^\d+$/.test(q) ? [{ number: Number(q) }] : []),
    ] },
    select: {
      id: true, number: true, title: true, projectId: true,
      project: { select: { name: true } },
    },
    take: 50,
  });
  const allowedTasks = [];
  for (const t of candidates) if (await can(user, t.projectId, "VIEWER")) allowedTasks.push(t);

  return Response.json({ projects: allowedProjects, tasks: allowedTasks });
}
