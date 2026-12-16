import { db } from "./db";

export async function loadTaskDetail(taskId: string) {
  const task = await db.task.findUnique({
    where: { id: taskId },
    include: {
      project: {
        select: {
          id: true,
          name: true,
          epicsEnabled: true,
          milestonesEnabled: true,
          depsEnabled: true,
          timeEnabled: true,
          fieldsEnabled: true,
          fields: { orderBy: [{ position: "asc" }, { id: "asc" }] },
        },
      },
      status: { select: { id: true, name: true, color: true } },
      epic: { select: { id: true, title: true } },
      milestone: { select: { id: true, title: true, dueDate: true, status: true, color: true } },
      owner: { select: { id: true, name: true, email: true } },
      assignees: {
        include: { user: { select: { id: true, name: true, email: true, avatarPath: true } } },
        orderBy: { user: { name: "asc" } },
      },
      tags: { select: { id: true, name: true, color: true }, orderBy: { name: "asc" } },
      checklist: { select: { id: true, label: true, done: true, rank: true }, orderBy: { rank: "asc" } },
      subtasks: {
        select: { id: true, number: true, title: true, statusId: true, ownerId: true },
        orderBy: { number: "asc" },
      },
      comments: {
        include: { author: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      },
      attachments: {
        include: { uploader: { select: { id: true, name: true } } },
        orderBy: { createdAt: "desc" },
      },
      timeEntries: {
        include: { user: { select: { id: true, name: true } } },
        orderBy: [{ date: "desc" }, { id: "desc" }],
      },
      fieldValues: true,
      activities: {
        include: { actor: { select: { id: true, name: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      },
      blocking: { include: { blocked: { select: { id: true, number: true, title: true } } } },
      blockedBy: { include: { blocker: { select: { id: true, number: true, title: true } } } },
    },
  });
  return task;
}

export type TaskDetail = NonNullable<Awaited<ReturnType<typeof loadTaskDetail>>>;

