import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { can } from "@/lib/rbac";
import { bus } from "@/lib/bus";
import { ensureDueSoonNotifications } from "@/lib/notifications";

export async function GET(req: Request) {
  const g = await withGuard(req, {});
  if ("error" in g) return g.error;

  await ensureDueSoonNotifications(g.user.id).catch(() => {});

  const url = new URL(req.url);
  const filter = url.searchParams.get("filter") ?? "all";
  const where: Record<string, unknown> = { userId: g.user.id };
  if (filter === "unread") where.readAt = null;
  else if (filter === "mentions") where.type = "MENTION";
  else if (filter === "assigned") where.type = "ASSIGNED";

  const [rows, unreadCount] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    db.notification.count({ where: { userId: g.user.id, readAt: null } }),
  ]);

  const taskIds = [...new Set(rows.map((r) => r.taskId).filter((id): id is string => Boolean(id)))];
  const tasks = taskIds.length
    ? await db.task.findMany({
        where: { id: { in: taskIds } },
        select: { id: true, number: true, title: true, projectId: true, project: { select: { name: true } } },
      })
    : [];
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  const accessCache = new Map<string, boolean>();
  const notifications = [];
  for (const r of rows) {
    const task = r.taskId ? taskMap.get(r.taskId) : null;
    const pid = task?.projectId ?? r.projectId;
    if (pid) {
      let ok = accessCache.get(pid);
      if (ok === undefined) {
        ok = await can(g.user, pid, "VIEWER");
        accessCache.set(pid, ok);
      }
      if (!ok) continue;
    }
    notifications.push({
      id: r.id,
      type: r.type,
      taskId: r.taskId,
      projectId: pid ?? null,
      message: r.message,
      readAt: r.readAt,
      createdAt: r.createdAt,
      task: task ? { id: task.id, number: task.number, title: task.title, projectName: task.project.name } : null,
    });
  }

  return Response.json({ notifications, unreadCount });
}

const PatchSchema = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ id: z.string().min(1) }),
]);

export async function PATCH(req: Request) {
  const g = await withGuard(req, { write: true });
  if ("error" in g) return g.error;
  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const now = new Date();
  if ("all" in body.data) {
    await db.notification.updateMany({
      where: { userId: g.user.id, readAt: null },
      data: { readAt: now },
    });
  } else {
    await db.notification.updateMany({
      where: { id: body.data.id, userId: g.user.id },
      data: { readAt: now },
    });
  }
  bus.emit(`user:${g.user.id}`);
  return Response.json({ ok: true });
}
