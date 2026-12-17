import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { buildCsv, csvResponseHeaders, type CsvCellValue } from "@/lib/csv";
import { extractFieldValue } from "@/lib/custom-fields";
import { formatDuration } from "@/lib/duration";
import { priorityLabel } from "@/lib/labels";
import { byRank } from "@/lib/rank";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

type Ctx = { params: Promise<{ id: string }> };

function formatFrDate(d: Date | null): string {
  if (!d) return "";
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const year = d.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id, action: "project.read" });
  if ("error" in g) return g.error;

  const url = new URL(req.url);
  const includeArchived = url.searchParams.get("includeArchived") === "1";
  const statusId = url.searchParams.get("statusId")?.trim() || "";
  const advanced = url.searchParams.get("advanced") !== "0";

  const project = await db.project.findUnique({
    where: { id },
    select: {
      name: true,
      epicsEnabled: true,
      milestonesEnabled: true,
      timeEnabled: true,
      fieldsEnabled: true,
      fields: { orderBy: [{ position: "asc" }, { id: "asc" }] },
    },
  });
  if (!project) return jsonError(404, "Projet introuvable");

  if (statusId) {
    const validStatus = await db.status.findFirst({ where: { id: statusId, projectId: id }, select: { id: true } });
    if (!validStatus) return jsonError(400, "Statut invalide");
  }

  const [tasks, allUsers] = await Promise.all([
    db.task.findMany({
      where: {
        projectId: id,
        isTemplate: false,
        ...(includeArchived ? {} : { archivedAt: null }),
        ...(statusId ? { statusId } : {}),
      },
      include: {
        status: { select: { name: true } },
        owner: { select: { name: true } },
        assignees: { include: { user: { select: { name: true } } } },
        tags: { select: { name: true }, orderBy: { name: "asc" } },
        epic: { select: { title: true } },
        milestone: { select: { title: true } },
        timeEntries: { select: { minutes: true } },
        fieldValues: true,
      },
    }),
    project.fieldsEnabled && advanced ? db.user.findMany({ select: { id: true, name: true } }) : Promise.resolve([]),
  ]);

  const userNameById = new Map(allUsers.map((u) => [u.id, u.name]));
  const customFields = advanced && project.fieldsEnabled ? project.fields : [];

  const headers: string[] = [
    "Tâche",
    "Titre",
    "Statut",
    "Priorité",
    "Assignés",
    "Responsable",
    "Date de début",
    "Échéance",
    "Étiquettes",
  ];
  if (includeArchived) headers.push("Archivée");
  if (advanced && project.epicsEnabled) headers.push("Epic");
  if (advanced && project.milestonesEnabled) headers.push("Jalon");
  if (advanced && project.timeEnabled) headers.push("Temps estimé (min)", "Temps estimé", "Temps passé (min)", "Temps passé");
  for (const f of customFields) headers.push(f.name);
  headers.push("Créée le");

  const sorted = tasks.sort(byRank);
  const rows: CsvCellValue[][] = sorted.map((t) => {
    const loggedMin = t.timeEntries.reduce((sum, e) => sum + e.minutes, 0);
    const row: CsvCellValue[] = [
      `#${t.number}`,
      t.title,
      t.status.name,
      priorityLabel(t.priority),
      t.assignees.map((a) => a.user.name).join(", "),
      t.owner.name,
      formatFrDate(t.startDate),
      formatFrDate(t.dueDate),
      t.tags.map((tg) => tg.name).join(", "),
    ];
    if (includeArchived) row.push(t.archivedAt ? "Oui" : "Non");
    if (advanced && project.epicsEnabled) row.push(t.epic?.title ?? "");
    if (advanced && project.milestonesEnabled) row.push(t.milestone?.title ?? "");
    if (advanced && project.timeEnabled) {
      row.push(
        t.estimateMin ?? "",
        t.estimateMin ? formatDuration(t.estimateMin) : "",
        loggedMin > 0 ? loggedMin : "",
        loggedMin > 0 ? formatDuration(loggedMin) : "",
      );
    }
    for (const f of customFields) {
      const fv = t.fieldValues.find((v) => v.fieldId === f.id);
      const val = extractFieldValue(f.type, fv);
      if (val === null || val === undefined) row.push("");
      else if (f.type === "BOOLEAN") row.push(val ? "Oui" : "Non");
      else if (f.type === "USER") row.push(userNameById.get(String(val)) ?? String(val));
      else row.push(String(val));
    }
    row.push(formatFrDate(t.createdAt));
    return row;
  });

  const csv = buildCsv(headers, rows);
  auditLog({
    event: "export.csv",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "project",
    targetId: id,
    meta: { kind: "tasks", rowCount: rows.length, includeArchived },
  });
  return new Response(csv, {
    status: 200,
    headers: csvResponseHeaders(`taches-${project.name}.csv`),
  });
}
