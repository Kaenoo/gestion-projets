import { db } from "@/lib/db";
import { withGuard } from "@/lib/api-guard";
import { emitConnectedUsers, emitProjectEvent } from "@/lib/events";

type Ctx = { params: Promise<{ id: string }> };

/** « Archiver les terminées » : action MEMBER/MANAGER, aucune donnée supprimée. */
export async function POST(req: Request, ctx: Ctx) {
  const { id: projectId } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId, action: "task.update" });
  if ("error" in g) return g.error;
  const result = await db.task.updateMany({
    where: {
      projectId,
      isTemplate: false,
      archivedAt: null,
      completedAt: { not: null },
      status: { category: { in: ["COMPLETED", "CANCELED"] } },
    },
    data: { archivedAt: new Date() },
  });
  if (result.count) {
    emitProjectEvent(projectId, { type: "task.bulk_archived", actorId: g.user.id, actorName: g.user.name });
    emitConnectedUsers({ type: "my_tasks.updated", actorId: g.user.id, actorName: g.user.name });
  }
  return Response.json({ count: result.count });
}
