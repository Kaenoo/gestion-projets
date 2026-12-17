import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { safeCsvFilename } from "@/lib/csv";
import { auditLog, extractRequestIp } from "@/lib/audit-log";
import { byRank } from "@/lib/rank";

type Ctx = { params: Promise<{ id: string }> };

/** Sauvegarde structurée JSON du projet (hors modèles isTemplate: true). */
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
      epicsEnabled: true,
      milestonesEnabled: true,
      timeEnabled: true,
      fieldsEnabled: true,
      depsEnabled: true,
      statuses: {
        orderBy: { position: "asc" },
        select: { id: true, name: true, color: true, category: true, position: true, wipLimit: true },
      },
      tags: {
        orderBy: { name: "asc" },
        select: { id: true, name: true, color: true },
      },
      epics: {
        orderBy: { title: "asc" },
        select: { id: true, title: true },
      },
      milestones: {
        orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
        select: { id: true, title: true, description: true, dueDate: true, status: true, color: true },
      },
      fields: {
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, name: true, type: true, options: true, position: true },
      },
    },
  });
  if (!project) return jsonError(404, "Projet introuvable");

  const tasks = await db.task.findMany({
    where: { projectId: id, isTemplate: false },
    select: {
      id: true,
      number: true,
      title: true,
      description: true,
      statusId: true,
      epicId: true,
      milestoneId: true,
      parentId: true,
      priority: true,
      rank: true,
      startDate: true,
      dueDate: true,
      estimateMin: true,
      completedAt: true,
      archivedAt: true,
      createdAt: true,
      updatedAt: true,
      owner: { select: { id: true, name: true, email: true } },
      assignees: { select: { user: { select: { id: true, name: true, email: true } } } },
      tags: { select: { id: true, name: true } },
      checklist: { orderBy: { rank: "asc" }, select: { id: true, label: true, done: true } },
      fieldValues: project.fieldsEnabled
        ? { select: { fieldId: true, textValue: true, numberValue: true, dateValue: true, boolValue: true, userValue: true } }
        : false,
      timeEntries: project.timeEnabled
        ? { orderBy: { date: "desc" }, select: { id: true, minutes: true, date: true, comment: true, user: { select: { id: true, name: true } } } }
        : false,
    },
  });

  const payload = {
    exportedAt: new Date().toISOString(),
    project: {
      id: project.id,
      name: project.name,
      description: project.description ?? "",
      visibility: project.visibility,
      modules: {
        epicsEnabled: project.epicsEnabled,
        milestonesEnabled: project.milestonesEnabled,
        timeEnabled: project.timeEnabled,
        fieldsEnabled: project.fieldsEnabled,
        depsEnabled: project.depsEnabled,
      },
    },
    statuses: project.statuses,
    tags: project.tags,
    ...(project.epicsEnabled ? { epics: project.epics } : {}),
    ...(project.milestonesEnabled ? { milestones: project.milestones } : {}),
    ...(project.fieldsEnabled ? { customFields: project.fields } : {}),
    tasks: tasks.sort(byRank).map((t) => ({
      ...t,
      assignees: t.assignees.map((a) => a.user),
    })),
  };

  const baseName = safeCsvFilename(`projet-${project.name}`).replace(/\.csv$/, ".json");
  auditLog({
    event: "export.json",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "project",
    targetId: id,
    meta: { taskCount: tasks.length },
  });
  return new Response(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${baseName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
