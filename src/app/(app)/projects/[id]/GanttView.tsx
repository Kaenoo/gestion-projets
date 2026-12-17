"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, CircleHelp, Crosshair, Diamond, Plus,
} from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { categoryLabel } from "@/lib/settings-labels";
import { priorityLabel, shortDate } from "@/lib/labels";
import { isMilestoneOverdue } from "@/lib/project-overview";
import { cn } from "@/lib/utils";
import { MilestoneModal, type MilestoneItem } from "./MilestoneModal";

type Task = {
  id: string; number: number; title: string; statusId: string; rank: string;
  priority: string; startDate: string | null; dueDate: string | null; epicId: string | null; parentId: string | null;
  status: { id: string; name: string; color: string; category: string };
  epic: { id: string; title: string } | null;
  blocking: { blockedId: string }[];
  blockedBy: { blockerId: string }[];
};
type Status = { id: string; name: string; color: string; category: string };
type Zoom = "jour" | "semaine" | "mois" | "trimestre";
const PX_PER_DAY: Record<Zoom, number> = { jour: 40, semaine: 12, mois: 4.5, trimestre: 1.8 };
const DAY = 86_400_000;
const rowHeight = 40;

type GanttRow =
  | { milestone: true; item: MilestoneItem }
  | { epic: true; key: string; title: string; depth: number; count: number }
  | { task: Task; depth: number };

export default function GanttView({
  id,
  readOnly,
  canManage = false,
  onOpenTask,
}: {
  id: string;
  readOnly: boolean;
  canManage?: boolean;
  onOpenTask: (taskId: string) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [zoom, setZoom] = useState<Zoom>("semaine");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<Record<string, { startDate: string | null; dueDate: string | null }>>({});
  const [milestoneDraft, setMilestoneDraft] = useState<Record<string, string>>({});
  const [isDragging, setIsDragging] = useState(false);
  const [milestoneModal, setMilestoneModal] = useState<{ open: true; item: MilestoneItem | null } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const { data: board } = useQuery({
    queryKey: ["board", id],
    queryFn: async () => (await (await fetch(`/api/projects/${id}`, { cache: "no-store" })).json()) as {
      statuses: Status[]; project?: { epicsEnabled?: boolean; milestonesEnabled?: boolean; depsEnabled?: boolean };
    },
  });
  const { data: tasksData } = useQuery({
    queryKey: ["project-tasks", id, false],
    queryFn: async () => (await (await fetch(`/api/projects/${id}/tasks`, { cache: "no-store" })).json()) as {
      tasks: Task[];
      project?: { epicsEnabled?: boolean; milestonesEnabled?: boolean; depsEnabled?: boolean };
    },
  });

  const epicsEnabled = !!(tasksData?.project?.epicsEnabled ?? board?.project?.epicsEnabled);
  const milestonesEnabled = !!(tasksData?.project?.milestonesEnabled ?? board?.project?.milestonesEnabled);
  const depsEnabled = !!(tasksData?.project?.depsEnabled ?? board?.project?.depsEnabled);

  const { data: milestonesData } = useQuery({
    queryKey: ["milestones", id],
    enabled: milestonesEnabled,
    queryFn: async () => {
      const r = await fetch(`/api/projects/${id}/milestones`, { cache: "no-store" });
      if (!r.ok) return { milestones: [] as MilestoneItem[] };
      const json = (await r.json().catch(() => null)) as { milestones?: MilestoneItem[] } | null;
      return { milestones: Array.isArray(json?.milestones) ? json.milestones : [] };
    },
  });

  const patch = useMutation({
    mutationFn: async (v: { taskId: string; startDate: string | null; dueDate: string | null }) => {
      const r = await fetch(`/api/tasks/${v.taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ startDate: v.startDate, dueDate: v.dueDate }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error || "Modification impossible");
    },
    onSuccess: (_d, v) => {
      setDraft((prev) => { const next = { ...prev }; delete next[v.taskId]; return next; });
      toast.success("Dates mises à jour.");
    },
    onError: (e, v) => {
      toast.error(e.message);
      setDraft((prev) => { const next = { ...prev }; delete next[v.taskId]; return next; });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["project-tasks", id] });
      void qc.invalidateQueries({ queryKey: ["board", id] });
      void qc.invalidateQueries({ queryKey: ["project-overview", id] });
    },
  });

  const patchMilestone = useMutation({
    mutationFn: async (v: { milestoneId: string; dueDate: string }) => {
      const r = await fetch(`/api/projects/${id}/milestones/${v.milestoneId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ dueDate: v.dueDate }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error || "Déplacement du jalon impossible");
    },
    onSuccess: (_d, v) => {
      setMilestoneDraft((prev) => { const next = { ...prev }; delete next[v.milestoneId]; return next; });
      toast.success("Date du jalon mise à jour.");
    },
    onError: (e, v) => {
      toast.error(e.message);
      setMilestoneDraft((prev) => { const next = { ...prev }; delete next[v.milestoneId]; return next; });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["milestones", id] });
      void qc.invalidateQueries({ queryKey: ["project-overview", id] });
      void qc.invalidateQueries({ queryKey: ["board-aux", id] });
    },
  });

  // Synchronisation temps réel SSE : mise en file d'attente pendant tout drag/resize actif.
  useRealtimeSync({
    url: `/api/projects/${id}/events`,
    paused: isDragging || patch.isPending || patchMilestone.isPending,
    onSync: () => {
      void qc.invalidateQueries({ queryKey: ["project-tasks", id] });
      void qc.invalidateQueries({ queryKey: ["milestones", id] });
      void qc.invalidateQueries({ queryKey: ["board", id] });
    },
  });

  const tasks = useMemo(() => (tasksData?.tasks ?? []).map((t) => ({ ...t, ...(draft[t.id] ?? {}) })), [tasksData?.tasks, draft]);
  const milestones = useMemo(
    () =>
      (milestonesData?.milestones ?? []).map((m) => ({
        ...m,
        dueDate: milestoneDraft[m.id] ?? m.dueDate,
      })),
    [milestonesData?.milestones, milestoneDraft],
  );

  const rows = useMemo<GanttRow[]>(() => {
    const milestoneRows: GanttRow[] = milestonesEnabled
      ? milestones.map((item) => ({ milestone: true as const, item }))
      : [];

    const taskIds = new Set(tasks.map((t) => t.id));
    const roots = tasks.filter((t) => !t.parentId || !taskIds.has(t.parentId));
    const childrenOf = (parentId: string) => tasks.filter((t) => t.parentId === parentId);
    const build = (list: Task[], depth: number): GanttRow[] =>
      list.flatMap((task) => {
        const children = collapsed.has(task.id) ? [] : build(childrenOf(task.id), depth + 1);
        return [{ task, depth }, ...children];
      });

    if (!epicsEnabled) return [...milestoneRows, ...build(roots, 0)];
    const groups = new Map<string, Task[]>();
    for (const t of roots) {
      const key = t.epicId ?? "sans-epic";
      groups.set(key, [...(groups.get(key) ?? []), t]);
    }
    const ordered = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const taskRows: GanttRow[] = ordered.flatMap(([key, list]) => {
      const title = list[0]?.epic?.title ?? "Sans Epic";
      const isCollapsed = collapsed.has(`epic:${key}`);
      return [
        { epic: true as const, key, title, depth: 0, count: list.length },
        ...(isCollapsed ? [] : build(list, 1)),
      ];
    });
    return [...milestoneRows, ...taskRows];
  }, [tasks, milestones, milestonesEnabled, collapsed, epicsEnabled]);

  const dated = tasks.filter((t) => t.startDate || t.dueDate);
  const minDate = useMemo(() => {
    const values = [
      ...dated.map((t) => new Date(t.startDate ?? t.dueDate!).getTime()),
      ...(milestonesEnabled ? milestones.map((m) => new Date(m.dueDate).getTime()) : []),
    ].filter(Number.isFinite);
    return new Date(Math.min(Date.now() - 7 * DAY, ...(values.length ? values : [Date.now()])) - 7 * DAY);
  }, [dated, milestones, milestonesEnabled]);

  const maxDate = useMemo(() => {
    const values = [
      ...dated.map((t) => new Date(t.dueDate ?? t.startDate!).getTime()),
      ...(milestonesEnabled ? milestones.map((m) => new Date(m.dueDate).getTime()) : []),
    ].filter(Number.isFinite);
    return new Date(Math.max(Date.now() + 14 * DAY, ...(values.length ? values : [Date.now()])) + 14 * DAY);
  }, [dated, milestones, milestonesEnabled]);

  const startDay = Math.floor(minDate.getTime() / DAY) * DAY;
  const totalDays = Math.ceil((maxDate.getTime() - startDay) / DAY) + 1;
  const pxPerDay = PX_PER_DAY[zoom];
  const width = totalDays * pxPerDay;
  const todayX = ((Math.floor(Date.now() / DAY) * DAY - startDay) / DAY) * pxPerDay;

  const ticks = useMemo(() => {
    const out: { x: number; label: string; major: boolean }[] = [];
    const step = zoom === "jour" ? 1 : zoom === "semaine" ? 7 : zoom === "mois" ? 30 : 90;
    for (let d = 0; d < totalDays; d += step) {
      const date = new Date(startDay + d * DAY);
      out.push({
        x: d * pxPerDay,
        label: new Intl.DateTimeFormat("fr-FR", zoom === "jour" ? { day: "2-digit", month: "short" } : { month: "short", year: "2-digit" }).format(date),
        major: zoom !== "jour" || date.getDay() === 1,
      });
    }
    return out;
  }, [zoom, totalDays, startDay, pxPerDay]);

  const barFor = (t: Task) => {
    const start = new Date(t.startDate ?? t.dueDate ?? new Date().toISOString()).getTime();
    const end = new Date(t.dueDate ?? t.startDate ?? new Date().toISOString()).getTime();
    const x = ((Math.floor(start / DAY) * DAY - startDay) / DAY) * pxPerDay;
    const w = Math.max(pxPerDay, ((Math.floor(end / DAY) * DAY - Math.floor(start / DAY) * DAY) / DAY) * pxPerDay + pxPerDay);
    return { x, w };
  };

  const milestoneX = (dueDate: string) => {
    const ms = new Date(dueDate).getTime();
    return ((Math.floor(ms / DAY) * DAY - startDay) / DAY) * pxPerDay + pxPerDay / 2;
  };

  const rowIndex = new Map(rows.flatMap((r, i) => ("task" in r ? [[r.task.id, i] as const] : [])));

  const draftRef = useRef(draft);
  useEffect(() => { draftRef.current = draft; }, [draft]);
  const milestoneDraftRef = useRef(milestoneDraft);
  useEffect(() => { milestoneDraftRef.current = milestoneDraft; }, [milestoneDraft]);

  const beginDrag = (e: React.PointerEvent, task: Task, mode: "move" | "start" | "end") => {
    if (readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const original = { startDate: task.startDate, dueDate: task.dueDate };
    const baseStart = new Date(original.startDate ?? original.dueDate ?? Date.now()).getTime();
    const baseEnd = new Date(original.dueDate ?? original.startDate ?? Date.now()).getTime();
    let moved = false;
    setIsDragging(true);
    const onMove = (ev: PointerEvent) => {
      const days = Math.round((ev.clientX - startX) / pxPerDay);
      if (Math.abs(ev.clientX - startX) > 3) moved = true;
      if (mode === "move") {
        setDraft((prev) => ({ ...prev, [task.id]: { startDate: iso(baseStart + days * DAY), dueDate: iso(baseEnd + days * DAY) } }));
      } else if (mode === "start") {
        setDraft((prev) => ({ ...prev, [task.id]: { ...original, startDate: iso(Math.min(baseStart + days * DAY, baseEnd)) } }));
      } else {
        setDraft((prev) => ({ ...prev, [task.id]: { ...original, dueDate: iso(Math.max(baseEnd + days * DAY, baseStart)) } }));
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setIsDragging(false);
      if (!moved) { onOpenTask(task.id); return; }
      const value = draftRef.current[task.id];
      if (!value || (value.startDate === original.startDate && value.dueDate === original.dueDate)) return;
      patch.mutate({ taskId: task.id, ...value });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const beginMilestoneDrag = (e: React.PointerEvent, item: MilestoneItem) => {
    if (readOnly) {
      setMilestoneModal({ open: true, item });
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const originalDue = item.dueDate;
    const baseTime = Math.floor(new Date(originalDue).getTime() / DAY) * DAY;
    let moved = false;
    setIsDragging(true);
    const onMove = (ev: PointerEvent) => {
      const days = Math.round((ev.clientX - startX) / pxPerDay);
      if (Math.abs(ev.clientX - startX) > 3) moved = true;
      if (!moved) return;
      const nextIso = iso(baseTime + days * DAY);
      setMilestoneDraft((prev) => ({ ...prev, [item.id]: nextIso }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setIsDragging(false);
      if (!moved) {
        setMilestoneModal({ open: true, item });
        return;
      }
      const nextDue = milestoneDraftRef.current[item.id];
      if (!nextDue || nextDue.slice(0, 10) === originalDue.slice(0, 10)) {
        setMilestoneDraft((prev) => { const next = { ...prev }; delete next[item.id]; return next; });
        return;
      }
      patchMilestone.mutate({ milestoneId: item.id, dueDate: nextDue });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  useEffect(() => {
    const onView = (e: Event) => { void e; scrollRef.current?.scrollTo({ left: todayX - 200, behavior: "smooth" }); };
    window.addEventListener("gantt:center-today", onView);
    return () => window.removeEventListener("gantt:center-today", onView);
  }, [todayX]);

  const unplanned = tasks.filter((t) => !t.startDate && !t.dueDate);

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 bg-white p-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <span className="text-xs text-zinc-500">Zoom</span>
        {(["jour", "semaine", "mois", "trimestre"] as Zoom[]).map((z) => (
          <button
            key={z}
            type="button"
            onClick={() => setZoom(z)}
            className={cn(
              "rounded-md px-2.5 py-1 text-xs capitalize transition-colors",
              zoom === z
                ? "bg-zinc-200/70 font-medium text-zinc-950 dark:bg-white/10 dark:text-white"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800",
            )}
          >
            {z}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          {milestonesEnabled && !readOnly && (
            <button
              type="button"
              onClick={() => setMilestoneModal({ open: true, item: null })}
              className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
            >
              <Plus size={13} /> Jalon
            </button>
          )}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event("gantt:center-today"))}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Crosshair size={13} /> Centrer sur aujourd&apos;hui
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="overflow-auto rounded-lg border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <div className="flex min-w-[900px]">
          <div className="sticky left-0 z-20 w-64 shrink-0 border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex h-10 items-center border-b border-zinc-200 px-3 text-xs font-semibold text-zinc-500 dark:border-zinc-800">
              {milestonesEnabled && milestones.length > 0 ? "Jalons & Tâches" : "Tâches"}
            </div>
            {rows.map((row) => {
              if ("milestone" in row) {
                const m = row.item;
                const overdue = isMilestoneOverdue(m);
                const reached = m.status === "REACHED";
                const dotColor = reached ? "#10b981" : overdue ? "#ef4444" : (m.color ?? "#71717a");
                return (
                  <div
                    key={`milestone-${m.id}`}
                    style={{ height: rowHeight }}
                    className="flex items-center gap-2 border-b border-zinc-100 bg-zinc-50/70 px-3 text-xs dark:border-zinc-800 dark:bg-zinc-800/30"
                  >
                    <Diamond size={13} style={{ color: dotColor }} fill={dotColor} className="shrink-0" />
                    <button
                      type="button"
                      onClick={() => setMilestoneModal({ open: true, item: m })}
                      className="min-w-0 flex-1 truncate text-left font-medium text-zinc-800 hover:text-zinc-950 hover:underline dark:text-zinc-100 dark:hover:text-white"
                      title={`${m.title} — ${shortDate(m.dueDate)}`}
                    >
                      {m.title}
                    </button>
                    {reached ? (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                        <CheckCircle2 size={10} /> Atteint
                      </span>
                    ) : overdue ? (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:bg-red-950/70 dark:text-red-300">
                        <AlertTriangle size={10} /> Retard
                      </span>
                    ) : (
                      <span className="shrink-0 whitespace-nowrap font-mono text-[10px] tabular-nums text-zinc-400">{shortDate(m.dueDate)}</span>
                    )}
                  </div>
                );
              }
              if ("epic" in row) {
                return (
                  <div
                    key={`epic-${row.key}`}
                    style={{ height: rowHeight }}
                    className="flex items-center gap-1 border-b border-zinc-100 bg-zinc-50 px-2 text-xs font-semibold dark:border-zinc-800 dark:bg-zinc-800/50"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const key = `epic:${row.key}`;
                        setCollapsed((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
                      }}
                      aria-label="Replier ou déplier"
                      className="text-zinc-400"
                    >
                      {collapsed.has(`epic:${row.key}`) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    </button>
                    <span className="truncate">{row.title} <span className="font-normal text-zinc-400">({row.count})</span></span>
                  </div>
                );
              }
              return (
                <div key={row.task.id} style={{ height: rowHeight }} className="flex items-center gap-1 border-b border-zinc-100 px-2 text-xs dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => {
                      const key = row.task.id;
                      setCollapsed((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
                    }}
                    aria-label="Replier ou déplier"
                    className="text-zinc-400"
                  >
                    {collapsed.has(row.task.id) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenTask(row.task.id)}
                    className="truncate text-left hover:text-zinc-950 hover:underline dark:hover:text-white"
                    style={{ paddingLeft: row.depth * 12 }}
                  >
                    <span className="font-mono text-[10px] text-zinc-400">#{row.task.number}</span> {row.task.title}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="relative" style={{ width, minHeight: rows.length * rowHeight + 40 }}>
            <div className="relative h-10 border-b border-zinc-200 dark:border-zinc-800">
              {ticks.map((t, i) => (
                <span key={i} className={cn("absolute top-2 text-[10px]", t.major ? "text-zinc-500 dark:text-zinc-400" : "text-zinc-300")} style={{ left: t.x + 2 }}>
                  {t.label}
                </span>
              ))}
            </div>

            {/* Repères verticaux discrets pour les jalons */}
            {milestonesEnabled && milestones.map((m) => {
              const x = milestoneX(m.dueDate);
              const reached = m.status === "REACHED";
              const overdue = isMilestoneOverdue(m);
              const lineColor = reached ? "#10b981" : overdue ? "#ef4444" : (m.color ?? "#71717a");
              return (
                <div
                  key={`ms-guide-${m.id}`}
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 top-10 w-px border-l border-dashed opacity-35"
                  style={{ left: x, borderColor: lineColor }}
                />
              );
            })}

            <div className="absolute bottom-0 top-10 w-px bg-red-400/70" style={{ left: todayX }} aria-label="Aujourd'hui" />

            {rows.map((row) => {
              if ("milestone" in row) {
                const m = row.item;
                const x = milestoneX(m.dueDate);
                const reached = m.status === "REACHED";
                const overdue = isMilestoneOverdue(m);
                const diamondColor = reached ? "#10b981" : overdue ? "#ef4444" : (m.color ?? "#71717a");
                const stateLabel = reached ? "Atteint" : overdue ? "En retard" : "Ouvert";
                return (
                  <div
                    key={`milestone-row-${m.id}`}
                    className="relative border-b border-zinc-100 bg-zinc-50/40 dark:border-zinc-800 dark:bg-zinc-800/20"
                    style={{ height: rowHeight }}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`Jalon ${m.title} (${stateLabel}, ${shortDate(m.dueDate)})`}
                      title={`${m.title} · ${shortDate(m.dueDate)} · ${stateLabel}${!readOnly ? " (glisser pour déplacer, cliquer pour modifier)" : ""}`}
                      onPointerDown={(e) => beginMilestoneDrag(e, m)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setMilestoneModal({ open: true, item: m });
                        }
                      }}
                      className="group absolute top-1/2 z-10 flex -translate-y-1/2 select-none items-center gap-2"
                      style={{ left: x - 9, cursor: readOnly ? "pointer" : "grab" }}
                    >
                      <span
                        className={cn(
                          "block h-[18px] w-[18px] shrink-0 rotate-45 rounded-[3px] border-2 border-white shadow-sm transition-transform group-hover:scale-110 dark:border-zinc-900",
                          overdue && "ring-2 ring-red-400/60",
                          reached && "ring-2 ring-emerald-400/50",
                        )}
                        style={{ backgroundColor: diamondColor }}
                      />
                      <span
                        className={cn(
                          "whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium shadow-xs",
                          reached
                            ? "bg-emerald-50/90 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-200"
                            : overdue
                              ? "bg-red-50/90 text-red-700 dark:bg-red-950/80 dark:text-red-200"
                              : "bg-white/90 text-zinc-700 dark:bg-zinc-900/90 dark:text-zinc-200",
                        )}
                      >
                        {m.title}
                        <span className="ml-1 font-mono text-[10px] opacity-70">{shortDate(m.dueDate)}</span>
                      </span>
                    </div>
                  </div>
                );
              }
              if ("epic" in row) {
                return (
                  <div key={`epic-row-${row.key}`} className="relative border-b border-zinc-100 bg-zinc-50/40 dark:border-zinc-800 dark:bg-zinc-800/20" style={{ height: rowHeight }} />
                );
              }
              const t = row.task;
              const { x, w } = barFor(t);
              const status = board?.statuses.find((s) => s.id === t.statusId);
              return (
                <div key={t.id} className="relative border-b border-zinc-100 dark:border-zinc-800" style={{ height: rowHeight }}>
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={`Déplacer ${t.title}`}
                    onPointerDown={(e) => beginDrag(e, t, "move")}
                    className="absolute top-1.5 flex h-7 items-center overflow-hidden rounded-md px-2 text-[10px] text-white shadow-sm"
                    style={{ left: x, width: w, backgroundColor: status?.color ?? "#52525b", cursor: readOnly ? "default" : "grab" }}
                  >
                    {!readOnly && <span className="absolute left-0 top-0 h-full w-2 cursor-ew-resize bg-black/20" onPointerDown={(e) => beginDrag(e, t, "start")} />}
                    <span className="truncate">{shortDate(t.startDate ?? t.dueDate)} → {shortDate(t.dueDate ?? t.startDate)} · {priorityLabel(t.priority)}</span>
                    {!readOnly && <span className="absolute right-0 top-0 h-full w-2 cursor-ew-resize bg-black/20" onPointerDown={(e) => beginDrag(e, t, "end")} />}
                  </div>
                </div>
              );
            })}

            {depsEnabled && (
              <svg className="pointer-events-none absolute inset-0 z-10" width={width} height={rows.length * rowHeight + 40}>
                <defs><marker id="fleche" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#a1a1aa" /></marker></defs>
                {tasks.flatMap((t) => t.blocking.map((edge) => {
                  const from = rowIndex.get(t.id);
                  const to = rowIndex.get(edge.blockedId);
                  if (from === undefined || to === undefined) return null;
                  const target = tasks.find((x) => x.id === edge.blockedId);
                  if (!target) return null;
                  const a = barFor(t); const b = barFor(target);
                  const x1 = a.x + a.w; const y1 = 40 + from * rowHeight + rowHeight / 2;
                  const x2 = b.x; const y2 = 40 + to * rowHeight + rowHeight / 2;
                  return <path key={`${t.id}-${edge.blockedId}`} d={`M${x1},${y1} C${x1 + 16},${y1} ${x2 - 16},${y2} ${x2},${y2}`} fill="none" stroke="#a1a1aa" strokeWidth="1.2" markerEnd="url(#fleche)" />;
                }))}
              </svg>
            )}
          </div>
        </div>
      </div>

      {unplanned.length > 0 && (
        <section className="rounded-lg border border-zinc-200 bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-label="Tâches non planifiées">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><CircleHelp size={15} /> Tâches non planifiées <span className="text-xs font-normal text-zinc-400">({unplanned.length})</span></h2>
          <ul className="space-y-1">
            {unplanned.map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-md bg-zinc-50 px-2 py-1.5 text-xs dark:bg-zinc-800/50">
                <span className="font-mono text-zinc-400">#{t.number}</span>
                <button type="button" onClick={() => onOpenTask(t.id)} className="flex-1 truncate text-left hover:underline">{t.title}</button>
                <span className="text-zinc-400">{categoryLabel(t.status.category)}</span>
                {!readOnly && <button type="button" onClick={() => patch.mutate({ taskId: t.id, startDate: iso(Date.now()), dueDate: iso(Date.now() + 7 * DAY) })} className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-1 font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"><Plus size={12} /> Planifier</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {milestoneModal && (
        <MilestoneModal
          projectId={id}
          milestone={milestoneModal.item}
          readOnly={readOnly}
          canManage={canManage}
          onClose={() => setMilestoneModal(null)}
        />
      )}
    </div>
  );
}

function iso(time: number): string { return new Date(time).toISOString(); }
