import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { projectCollaboratorIds } from "@/lib/project-users";

type Ctx = { params: Promise<{ id: string }> };

/** Collaborateurs assignables/mentionnables : lecture seule, accessible dès le rôle VIEWER. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id });
  if ("error" in g) return g.error;
  const ids = await projectCollaboratorIds(id);
  const users = ids.size
    ? await db.user.findMany({
        where: { id: { in: [...ids] } },
        select: { id: true, name: true, email: true },
        orderBy: { name: "asc" },
      })
    : [];
  return Response.json({ users });
}
