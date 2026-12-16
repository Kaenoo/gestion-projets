import { db } from "./db";
import { withGuard, jsonError, type ProjectAction } from "./api-guard";
import type { User } from "@prisma/client";

export async function withTaskGuard(
  req: Request,
  taskId: string,
  opts: { write?: boolean; action?: ProjectAction } = {},
): Promise<{ error: Response } | { user: User; projectId: string }> {
  const task = await db.task.findUnique({ where: { id: taskId }, select: { projectId: true } });
  if (!task) return { error: jsonError(404, "Tâche introuvable") };
  const result = await withGuard(req, {
    write: opts.write,
    projectId: task.projectId,
    action: opts.action ?? (opts.write ? "task.update" : "project.read"),
  });
  if ("error" in result && result.error) return { error: result.error };
  return { user: result.user!, projectId: task.projectId };
}
