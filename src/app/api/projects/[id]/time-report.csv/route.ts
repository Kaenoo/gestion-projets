import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { buildCsv, csvResponseHeaders } from "@/lib/csv";
import { formatDuration } from "@/lib/duration";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

type Ctx = { params: Promise<{ id: string }> };

function formatFrDate(d: Date): string {
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const year = d.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

function parseDayBound(raw: string, endOfDay: boolean): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { projectId: id, action: "project.read" });
  if ("error" in g) return g.error;

  const project = await db.project.findUnique({
    where: { id },
    select: { name: true, timeEnabled: true },
  });
  if (!project) return jsonError(404, "Projet introuvable");
  if (!project.timeEnabled) return jsonError(400, "Le module Suivi du temps est désactivé");

  const url = new URL(req.url);
  const fromRaw = url.searchParams.get("from")?.trim() || "";
  const toRaw = url.searchParams.get("to")?.trim() || "";
  const userId = url.searchParams.get("userId")?.trim() || "";

  const fromDate = fromRaw ? parseDayBound(fromRaw, false) : null;
  const toDate = toRaw ? parseDayBound(toRaw, true) : null;
  if ((fromRaw && !fromDate) || (toRaw && !toDate)) {
    return jsonError(400, "Format de date invalide (attendu AAAA-MM-JJ)");
  }
  if (fromDate && toDate && fromDate > toDate) {
    return jsonError(400, "La date de début doit précéder la date de fin");
  }

  const entries = await db.timeEntry.findMany({
    where: {
      task: { projectId: id, isTemplate: false },
      ...(userId ? { userId } : {}),
      ...(fromDate || toDate
        ? {
            date: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {}),
    },
    orderBy: [{ date: "desc" }, { id: "desc" }],
    include: {
      user: { select: { name: true } },
      task: { select: { number: true, title: true } },
    },
  });

  const headers = [
    "Date",
    "Collaborateur",
    "Tâche",
    "Titre",
    "Durée (min)",
    "Durée",
    "Commentaire",
  ];

  const rows = entries.map((e) => [
    formatFrDate(e.date),
    e.user.name,
    `#${e.task.number}`,
    e.task.title,
    e.minutes,
    formatDuration(e.minutes),
    e.comment ?? "",
  ]);

  const csv = buildCsv(headers, rows);
  const filename = `rapport-temps-${project.name}.csv`;
  auditLog({
    event: "export.csv",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "project",
    targetId: id,
    meta: { kind: "time_report", rowCount: rows.length },
  });

  return new Response(csv, {
    status: 200,
    headers: csvResponseHeaders(filename),
  });
}
