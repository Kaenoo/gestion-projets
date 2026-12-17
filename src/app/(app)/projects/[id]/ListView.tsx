"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FieldType } from "@prisma/client";
import {
  ArrowDown, ArrowUp, Bookmark, Calendar, Check, Clock, Diamond, Loader2, Plus, Search, SlidersHorizontal, UserPlus, X,
} from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { extractFieldValue } from "@/lib/custom-fields";
import { formatDuration, timeProgress } from "@/lib/duration";
import { shortDate } from "@/lib/labels";
import { byRank } from "@/lib/rank";
import { cn } from "@/lib/utils";

type CustomFieldDef = { id: string; name: string; type: FieldType; options: string[] };
type CustomFieldVal = {
  fieldId: string;
  textValue: string | null;
  numberValue: number | null;
  dateValue: string | null;
  boolValue: boolean | null;
  userValue: string | null;
};

type Status = { id: string; name: string; color: string; category: string; position?: number };

type Task = {
  id: string; number: number; title: string; statusId: string; rank: string;
  priority: string; startDate: string | null; dueDate: string | null; createdAt: string;
  ownerId: string; epicId: string | null; milestoneId?: string | null; archivedAt: string | null;
  estimateMin: number | null; loggedMin: number; isTemplate: boolean;
  assignees: { userId: string }[];
  tags: { id: string; name: string; color: string }[];
  epic: { id: string; title: string } | null;
  milestone?: { id: string; title: string; dueDate: string; status: string; color: string | null } | null;
  status?: { id: string; name: string; color: string; category: string };
  fieldValues?: CustomFieldVal[];
};

type Aux = {
  users: { id: string; name: string }[];
  tags: { id: string; name: string; color: string }[];
  epics: { id: string; title: string }[];
  milestones: { id: string; title: string; dueDate: string; status: string; color: string | null }[];
};

type SortKey = "title" | "status" | "priority" | "assignees" | "owner" | "dueDate" | "createdAt";
type Sort = { key: SortKey; dir: "asc" | "desc" }[];
type SavedFilter = { id: string; name: string; query: unknown };

type Filter = {
  q: string; statusId: string; assignee: string; owner: string;
  tag: string; priority: string; epic: string; milestone: string; due: string;
  cf: Record<string, string>;
};
const EMPTY: Filter = { q: "", statusId: "", assignee: "", owner: "", tag: "", priority: "", epic: "", milestone: "", due: "", cf: {} };
const MAX_SAVED_FILTERS = 30;

const PRIORITY_ORDER: Record<string, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3, NONE: 4 };

const PRIORITY_STYLE: Record<string, { dot: string; text: string; label: string }> = {
  URGENT: { dot: "bg-red-500", text: "text-red-700 dark:text-red-300", label: "Urgente" },
  HIGH: { dot: "bg-orange-500", text: "text-orange-700 dark:text-orange-300", label: "Haute" },
  NORMAL: { dot: "bg-blue-500", text: "text-blue-700 dark:text-blue-300", label: "Normale" },
  LOW: { dot: "bg-zinc-400", text: "text-zinc-600 dark:text-zinc-300", label: "Basse" },
  NONE: { dot: "bg-transparent", text: "text-zinc-400 dark:text-zinc-500", label: "Aucune" },
};

const OPTION_CLASS = "bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100";

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

function formatDue(iso: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

function formatCustomDate(value: unknown): string {
  if (typeof value !== "string" || !value) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric" }).format(d);
}

function isPastDue(iso: string | null) {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(d);
  due.setHours(0, 0, 0, 0);
  return due < today;
}

function isTerminalCategory(category?: string) {
  return category === "COMPLETED" || category === "CANCELED";
}

function avatarTone(id: string) {
  const tones = [
    "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200",
    "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-200",
    "bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-200",
    "bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-200",
    "bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-200",
  ];
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return tones[hash % tones.length];
}

export default function ListView({
  id: projectId, readOnly, onOpenTask,
}: {
  id: string; readOnly: boolean; onOpenTask: (id: string) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>(EMPTY);
  const [saveName, setSaveName] = useState("");
  const [showSave, setShowSave] = useState(false);
  const [archived, setArchived] = useState(false);
  const [sort, setSort] = useState<Sort>([{ key: "createdAt", dir: "desc" }]);
  const [quickTitle, setQuickTitle] = useState("");
  const [cfOpen, setCfOpen] = useState(false);
  const savePopoverRef = useRef<HTMLDivElement>(null);
  const cfPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showSave && !cfOpen) return;
    const onDown = (e: MouseEvent) => {
      if (showSave && savePopoverRef.current && !savePopoverRef.current.contains(e.target as Node)) {
        setShowSave(false);
      }
      if (cfOpen && cfPopoverRef.current && !cfPopoverRef.current.contains(e.target as Node)) {
        setCfOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowSave(false);
        setCfOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [showSave, cfOpen]);

  const { data: board } = useQuery({
    queryKey: ["board", projectId],
    queryFn: async () => {
      const r = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
      if (!r.ok) throw new Error("Impossible de charger le projet");
      const json = (await r.json()) as {
        statuses?: Status[];
        tasks?: { rank: string }[];
        project?: { epicsEnabled?: boolean; milestonesEnabled?: boolean; timeEnabled?: boolean; fieldsEnabled?: boolean };
      };
      return {
        statuses: Array.isArray(json.statuses) ? json.statuses : [],
        tasks: Array.isArray(json.tasks) ? [...json.tasks].sort(byRank) : [],
        project: json.project,
      };
    },
  });

  const { data: tasksPayload, isLoading } = useQuery({
    queryKey: ["project-tasks", projectId, archived],
    queryFn: async () => {
      const r = await fetch(`/api/projects/${projectId}/tasks${archived ? "?archived=1" : ""}`, { cache: "no-store" });
      if (!r.ok) throw new Error("Impossible de charger les tâches");
      const json = (await r.json()) as {
        project?: { epicsEnabled?: boolean; milestonesEnabled?: boolean; timeEnabled?: boolean; fieldsEnabled?: boolean };
        customFields?: CustomFieldDef[];
        tasks?: Task[];
      };
      return {
        project: json.project,
        customFields: Array.isArray(json.customFields) ? json.customFields : [],
        tasks: Array.isArray(json.tasks) ? json.tasks : [],
      };
    },
  });

  const statuses = board?.statuses ?? [];
  const epicsEnabled = !!(tasksPayload?.project?.epicsEnabled ?? board?.project?.epicsEnabled);
  const milestonesEnabled = !!(tasksPayload?.project?.milestonesEnabled ?? board?.project?.milestonesEnabled);
  const timeEnabled = !!(tasksPayload?.project?.timeEnabled ?? board?.project?.timeEnabled);
  const fieldsEnabled = !!(tasksPayload?.project?.fieldsEnabled ?? board?.project?.fieldsEnabled);
  const customFields = useMemo(
    () => (fieldsEnabled ? (tasksPayload?.customFields ?? []) : []),
    [fieldsEnabled, tasksPayload?.customFields],
  );

  const { data: aux } = useQuery({
    queryKey: ["board-aux", projectId],
    queryFn: async (): Promise<Aux> => {
      const [u, t, e, ms] = await Promise.all([
        fetch(`/api/projects/${projectId}/collaborators`).then((r) => (r.ok ? r.json() : { users: [] })).catch(() => ({ users: [] })),
        fetch(`/api/projects/${projectId}/tags`).then((r) => (r.ok ? r.json() : { tags: [] })).catch(() => ({ tags: [] })),
        fetch(`/api/projects/${projectId}/epics`).then((r) => (r.ok ? r.json() : { epics: [] })).catch(() => ({ epics: [] })),
        fetch(`/api/projects/${projectId}/milestones`).then((r) => (r.ok ? r.json() : { milestones: [] })).catch(() => ({ milestones: [] })),
      ]);
      return {
        users: Array.isArray(u.users) ? u.users : [],
        tags: Array.isArray(t.tags) ? t.tags : [],
        epics: Array.isArray(e.epics) ? e.epics : [],
        milestones: Array.isArray(ms.milestones) ? ms.milestones : [],
      };
    },
  });

  // Synchronisation temps réel SSE : conserve filtres, tri et popovers ouverts.
  useRealtimeSync({
    url: `/api/projects/${projectId}/events`,
    onSync: () => {
      void qc.invalidateQueries({ queryKey: ["project-tasks", projectId] });
      void qc.invalidateQueries({ queryKey: ["board", projectId] });
      void qc.invalidateQueries({ queryKey: ["board-aux", projectId] });
      void qc.invalidateQueries({ queryKey: ["milestones", projectId] });
    },
  });

  const { data: savedData } = useQuery({
    queryKey: ["saved-filters", projectId],
    queryFn: async () => {
      const r = await fetch(`/api/projects/${projectId}/saved-filters`, { cache: "no-store" });
      if (!r.ok) return { filters: [] as SavedFilter[] };
      const json = (await r.json().catch(() => null)) as { filters?: SavedFilter[] } | null;
      return { filters: Array.isArray(json?.filters) ? json.filters : [] };
    },
  });
  const saved = savedData?.filters ?? [];
  const saveLimitReached = saved.length >= MAX_SAVED_FILTERS;

  const saveFilter = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/saved-filters`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: saveName.trim(), query: filter }),
      });
      const payload = await res.json().catch(() => ({} as { error?: string }));
      if (!res.ok) throw new Error(payload.error ?? "Impossible d'enregistrer le filtre");
      return payload as { filter: SavedFilter };
    },
    onSuccess: (res) => {
      setSaveName("");
      setShowSave(false);
      toast.success("Filtre enregistré.");
      qc.setQueryData<{ filters: SavedFilter[] }>(["saved-filters", projectId], (old) => {
        const next = old?.filters ? [...old.filters] : [];
        if (!next.some((f) => f.id === res.filter.id)) next.push(res.filter);
        return { filters: next };
      });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteFilter = useMutation({
    mutationFn: async (filterId: string) => {
      await fetch(`/api/projects/${projectId}/saved-filters/${filterId}`, { method: "DELETE" });
    },
    onSuccess: () => {
      toast.success("Filtre supprimé.");
      void qc.invalidateQueries({ queryKey: ["saved-filters", projectId] });
    },
  });

  const patch = useMutation({
    mutationFn: async ({ taskId, data }: { taskId: string; data: Record<string, unknown> }) => {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((payload as { error?: string }).error ?? "Enregistrement impossible");
    },
    onMutate: async ({ taskId, data }) => {
      await qc.cancelQueries({ queryKey: ["project-tasks", projectId] });
      const previous = qc.getQueryData<{ project?: unknown; customFields: CustomFieldDef[]; tasks: Task[] }>(["project-tasks", projectId, archived]);
      qc.setQueryData<{ project?: unknown; customFields: CustomFieldDef[]; tasks: Task[] }>(["project-tasks", projectId, archived], (old) => {
        if (!old) return old;
        return { ...old, tasks: old.tasks.map((t) => (t.id === taskId ? { ...t, ...normalizePatch(data, statuses) } : t)) };
      });
      return { previous };
    },
    onError: (err: Error, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(["project-tasks", projectId, archived], ctx.previous);
      toast.error(err.message);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["project-tasks", projectId] });
      void qc.invalidateQueries({ queryKey: ["board", projectId] });
    },
  });

  const quickAdd = useMutation({
    mutationFn: async (title: string) => {
      const defaultStatus = statuses.find((s) => !isTerminalCategory(s.category)) ?? statuses[0];
      if (!defaultStatus) throw new Error("Aucun statut disponible pour créer une tâche");
      const res = await fetch(`/api/projects/${projectId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, statusId: defaultStatus.id, priority: "NONE" }),
      });
      const payload = await res.json().catch(() => ({} as { error?: string }));
      if (!res.ok) throw new Error((payload as { error?: string }).error ?? "Création impossible");
      return payload;
    },
    onSuccess: () => {
      setQuickTitle("");
      toast.success("Tâche ajoutée.");
      void qc.invalidateQueries({ queryKey: ["project-tasks", projectId] });
      void qc.invalidateQueries({ queryKey: ["board", projectId] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function toggleSort(key: SortKey, additive: boolean) {
    setSort((prev) => {
      const existing = prev.find((s) => s.key === key);
      if (!additive) return [{ key, dir: existing?.dir === "asc" ? "desc" : "asc" }];
      if (!existing) return [...prev, { key, dir: "asc" }];
      if (existing.dir === "asc") return prev.map((s) => (s.key === key ? { ...s, dir: "desc" } : s));
      return prev.filter((s) => s.key !== key);
    });
  }

  const visible = useMemo(() => {
    const q = filter.q.trim().toLowerCase();
    const rows = (tasksPayload?.tasks ?? []).filter((t) => {
      if (q && !t.title.toLowerCase().includes(q) && !`#${t.number}`.includes(q)) return false;
      if (filter.statusId && t.statusId !== filter.statusId) return false;
      if (filter.assignee && !t.assignees.some((a) => a.userId === filter.assignee)) return false;
      if (filter.owner && t.ownerId !== filter.owner) return false;
      if (filter.tag && !t.tags.some((tg) => tg.id === filter.tag)) return false;
      if (filter.priority && t.priority !== filter.priority) return false;
      if (filter.epic && t.epicId !== filter.epic) return false;
      if (filter.milestone && t.milestoneId !== filter.milestone) return false;
      if (filter.due && (!t.dueDate || t.dueDate.slice(0, 10) > filter.due)) return false;
      for (const f of customFields) {
        const wanted = (filter.cf[f.id] ?? "").trim();
        if (!wanted) continue;
        const row = t.fieldValues?.find((v) => v.fieldId === f.id);
        const val = extractFieldValue(f.type, row);
        if (val === null || val === undefined) return false;
        if (f.type === "TEXT") {
          if (!String(val).toLowerCase().includes(wanted.toLowerCase())) return false;
        } else if (f.type === "NUMBER") {
          if (Number(val) !== Number(wanted)) return false;
        } else if (f.type === "DATE") {
          if (String(val).slice(0, 10) !== wanted) return false;
        } else if (f.type === "BOOLEAN") {
          if (String(Boolean(val)) !== wanted) return false;
        } else if (String(val) !== wanted) {
          return false;
        }
      }
      return true;
    });
    rows.sort((a, b) => {
      for (const s of sort) {
        const delta = compare(a, b, s.key, aux);
        if (delta) return s.dir === "asc" ? delta : -delta;
      }
      return 0;
    });
    return rows;
  }, [tasksPayload?.tasks, filter, customFields, sort, aux]);

  const applySaved = (raw: unknown) => {
    const q = (raw ?? {}) as Record<string, unknown>;
    const known = new Set(customFields.map((f) => f.id));
    const cf: Record<string, string> = {};
    if (q.cf && typeof q.cf === "object") {
      for (const [k, v] of Object.entries(q.cf as Record<string, unknown>)) {
        if (typeof v === "string" && known.has(k)) cf[k] = v;
      }
    }
    for (const [k, v] of Object.entries(q)) {
      if (k.startsWith("cf_") && typeof v === "string") {
        const fid = k.slice(3);
        if (known.has(fid)) cf[fid] = v;
      }
    }
    setFilter({
      q: typeof q.q === "string" ? q.q : "",
      statusId: typeof q.statusId === "string" ? q.statusId : "",
      assignee: typeof q.assignee === "string" ? q.assignee : "",
      owner: typeof q.owner === "string" ? q.owner : "",
      tag: typeof q.tag === "string" ? q.tag : "",
      priority: typeof q.priority === "string" ? q.priority : "",
      epic: typeof q.epic === "string" ? q.epic : "",
      milestone: typeof q.milestone === "string" ? q.milestone : "",
      due: typeof q.due === "string" ? q.due : "",
      cf,
    });
  };

  const activeCfCount = customFields.reduce((acc, f) => acc + ((filter.cf[f.id] ?? "").trim() ? 1 : 0), 0);
  const hasActiveFilter = Boolean(
    filter.q || filter.statusId || filter.assignee || filter.owner || filter.tag || filter.priority || filter.epic || filter.milestone || filter.due
    || activeCfCount > 0,
  );
  const colCount = 7 + (epicsEnabled ? 1 : 0) + (milestonesEnabled ? 1 : 0) + (timeEnabled ? 1 : 0) + customFields.length;

  return (
    <div className="mt-4 space-y-3">
      <section className="rounded-xl border border-zinc-200 bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-label="Filtres de la liste">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={filter.q}
              onChange={(e) => setFilter({ ...filter, q: e.target.value })}
              placeholder="Rechercher une tâche…"
              aria-label="Rechercher"
              className="h-8 w-full rounded-md border border-zinc-200 bg-white py-1 pl-9 pr-2.5 text-xs text-zinc-800 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-500"
            />
          </div>
          <select value={filter.statusId} onChange={(e) => setFilter({ ...filter, statusId: e.target.value })} aria-label="Filtrer par statut" className="h-8 rounded-md border border-zinc-200 bg-white px-2 py-0 text-xs outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900">
            <option value="">Tous les statuts</option>
            {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={filter.assignee} onChange={(e) => setFilter({ ...filter, assignee: e.target.value })} aria-label="Filtrer par assigné" className="h-8 rounded-md border border-zinc-200 bg-white px-2 py-0 text-xs outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900">
            <option value="">Tous les assignés</option>
            {(aux?.users ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select value={filter.owner} onChange={(e) => setFilter({ ...filter, owner: e.target.value })} aria-label="Filtrer par responsable" className="h-8 rounded-md border border-zinc-200 bg-white px-2 py-0 text-xs outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900">
            <option value="">Tous les responsables</option>
            {(aux?.users ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select value={filter.tag} onChange={(e) => setFilter({ ...filter, tag: e.target.value })} aria-label="Filtrer par étiquette" className="h-8 rounded-md border border-zinc-200 bg-white px-2 py-0 text-xs outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900">
            <option value="">Toutes les étiquettes</option>
            {(aux?.tags ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <select value={filter.priority} onChange={(e) => setFilter({ ...filter, priority: e.target.value })} aria-label="Filtrer par priorité" className="h-8 rounded-md border border-zinc-200 bg-white px-2 py-0 text-xs outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900">
            <option value="">Toutes les priorités</option>
            {(["URGENT", "HIGH", "NORMAL", "LOW", "NONE"] as const).map((p) => <option key={p} value={p}>{PRIORITY_STYLE[p].label}</option>)}
          </select>
          {epicsEnabled && (
            <select value={filter.epic} onChange={(e) => setFilter({ ...filter, epic: e.target.value })} aria-label="Filtrer par Epic" className="h-8 rounded-md border border-zinc-200 bg-white px-2 py-0 text-xs outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900">
              <option value="">Tous les Epics</option>
              {(aux?.epics ?? []).map((ep) => <option key={ep.id} value={ep.id}>{ep.title}</option>)}
            </select>
          )}
          {milestonesEnabled && (
            <select value={filter.milestone} onChange={(e) => setFilter({ ...filter, milestone: e.target.value })} aria-label="Filtrer par jalon" className="h-8 rounded-md border border-zinc-200 bg-white px-2 py-0 text-xs outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900">
              <option value="">Tous les jalons</option>
              {(aux?.milestones ?? []).map((ms) => <option key={ms.id} value={ms.id}>{ms.title}</option>)}
            </select>
          )}
          <label className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2 text-xs text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
            <span className="whitespace-nowrap font-medium">Échéance ≤</span>
            <input
              type="date"
              value={filter.due}
              onChange={(e) => setFilter({ ...filter, due: e.target.value })}
              aria-label="Échéance au plus tard"
              className="h-6 border-0 bg-transparent px-0 py-0 text-xs text-zinc-800 outline-none focus:ring-0 dark:bg-transparent dark:text-zinc-200"
            />
          </label>

          {customFields.length > 0 && (
            <div ref={cfPopoverRef} className="relative">
              <button
                type="button"
                aria-expanded={cfOpen}
                aria-haspopup="dialog"
                onClick={() => setCfOpen((v) => !v)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
                  activeCfCount > 0 || cfOpen
                    ? "border-zinc-400 bg-zinc-100 text-zinc-900 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"
                    : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800",
                )}
              >
                <SlidersHorizontal size={13} />
                <span>Champs</span>
                {activeCfCount > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-zinc-900 px-1 text-[10px] font-semibold tabular-nums text-white dark:bg-zinc-100 dark:text-zinc-950">
                    {activeCfCount}
                  </span>
                )}
              </button>

              {cfOpen && (
                <div
                  role="dialog"
                  aria-label="Filtrer par champs personnalisés"
                  className="absolute right-0 top-full z-30 mt-1.5 w-72 rounded-xl border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
                >
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                      Champs personnalisés
                    </span>
                    {activeCfCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilter((prev) => ({ ...prev, cf: {} }))}
                        className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        Effacer
                      </button>
                    )}
                  </div>
                  <div className="space-y-2.5">
                    {customFields.map((f) => {
                      const current = filter.cf[f.id] ?? "";
                      const setCf = (v: string) => setFilter((prev) => ({ ...prev, cf: { ...prev.cf, [f.id]: v } }));
                      return (
                        <label key={f.id} className="block space-y-1 text-xs">
                          <span className="flex items-center justify-between font-medium text-zinc-700 dark:text-zinc-300">
                            <span className="truncate">{f.name}</span>
                            {f.type === "DATE" && (
                              <span className="text-[10px] font-normal text-zinc-400">Date exacte</span>
                            )}
                          </span>
                          {f.type === "SELECT" ? (
                            <select
                              value={current}
                              onChange={(e) => setCf(e.target.value)}
                              aria-label={`Filtrer par ${f.name}`}
                              className="h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs text-zinc-800 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            >
                              <option value="">Tous</option>
                              {f.options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                            </select>
                          ) : f.type === "BOOLEAN" ? (
                            <select
                              value={current}
                              onChange={(e) => setCf(e.target.value)}
                              aria-label={`Filtrer par ${f.name}`}
                              className="h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs text-zinc-800 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            >
                              <option value="">Tous</option>
                              <option value="true">Oui</option>
                              <option value="false">Non</option>
                            </select>
                          ) : f.type === "USER" ? (
                            <select
                              value={current}
                              onChange={(e) => setCf(e.target.value)}
                              aria-label={`Filtrer par ${f.name}`}
                              className="h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs text-zinc-800 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            >
                              <option value="">Tous</option>
                              {(aux?.users ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                            </select>
                          ) : (
                            <input
                              type={f.type === "DATE" ? "date" : f.type === "NUMBER" ? "number" : "text"}
                              value={current}
                              onChange={(e) => setCf(e.target.value)}
                              placeholder={f.type === "TEXT" ? "Contient…" : f.type === "NUMBER" ? "Valeur exacte…" : undefined}
                              aria-label={`Filtrer par ${f.name}`}
                              className="h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs text-zinc-800 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {hasActiveFilter && (
            <button type="button" onClick={() => setFilter(EMPTY)} className="rounded-md px-2 py-1.5 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
              Réinitialiser
            </button>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-2 dark:border-zinc-800">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-zinc-400">
            <Bookmark size={12} /> Filtres
          </span>
          {saved.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
              <button type="button" onClick={() => applySaved(s.query)} className="max-w-[160px] truncate hover:text-zinc-950 hover:underline dark:hover:text-white" title={`Appliquer le filtre « ${s.name} »`}>
                {s.name}
              </button>
              {!readOnly && (
                <button type="button" onClick={() => deleteFilter.mutate(s.id)} aria-label={`Supprimer le filtre ${s.name}`} className="rounded-full p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700 dark:hover:text-red-400">
                  <X size={10} />
                </button>
              )}
            </span>
          ))}
          {saved.length === 0 && <span className="text-[11px] text-zinc-400">Aucun filtre enregistré</span>}

          {!readOnly && (
            <div ref={savePopoverRef} className="relative ml-1">
              <button
                type="button"
                onClick={() => setShowSave((v) => !v)}
                disabled={!hasActiveFilter || saveLimitReached}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
                title={
                  saveLimitReached
                    ? "Limite de filtres enregistrés atteinte"
                    : hasActiveFilter
                      ? "Enregistrer la combinaison de filtres actuelle"
                      : "Posez au moins un filtre pour pouvoir l'enregistrer"
                }
              >
                <Plus size={12} /> Enregistrer le filtre
              </button>
              {showSave && (
                <div className="absolute left-0 top-full z-30 mt-1 w-64 rounded-lg border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                  <p className="mb-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">Nom du filtre</p>
                  <input
                    autoFocus
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && saveName.trim()) saveFilter.mutate();
                      if (e.key === "Escape") setShowSave(false);
                    }}
                    placeholder="Ex. Mes tâches urgentes"
                    aria-label="Nom du filtre à sauvegarder"
                    className="h-8 w-full rounded-md border border-zinc-200 bg-white px-2 text-xs outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:focus:border-zinc-500"
                  />
                  <div className="mt-2 flex items-center justify-end gap-1.5">
                    <button type="button" onClick={() => { setShowSave(false); setSaveName(""); }} className="rounded-md px-2 py-1 text-[11px] text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800">
                      Annuler
                    </button>
                    <button type="button" disabled={!saveName.trim() || saveFilter.isPending} onClick={() => saveFilter.mutate()} className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white">
                      {saveFilter.isPending && <Loader2 size={11} className="animate-spin" />}
                      {saveFilter.isPending ? "Enregistrement…" : "Enregistrer"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
            Voir les archivées
          </label>
        </div>
      </section>

      <div className="rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50/90 dark:border-zinc-800 dark:bg-zinc-800/50">
              <tr>
                <Th label="TÂCHE" sortKey="title" sort={sort} onSort={toggleSort} className="min-w-[240px]" />
                <Th label="STATUT" sortKey="status" sort={sort} onSort={toggleSort} className="w-[140px]" />
                <Th label="PRIORITÉ" sortKey="priority" sort={sort} onSort={toggleSort} className="w-[120px]" />
                <Th label="ASSIGNÉS" sortKey="assignees" sort={sort} onSort={toggleSort} className="w-[155px]" />
                <Th label="RESPONSABLE" sortKey="owner" sort={sort} onSort={toggleSort} className="w-[140px]" />
                <Th label="ÉCHÉANCE" sortKey="dueDate" sort={sort} onSort={toggleSort} className="w-[125px]" />
                {epicsEnabled && <th className="w-[135px] whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">EPIC</th>}
                {milestonesEnabled && <th className="w-[140px] whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">JALON</th>}
                {timeEnabled && <th className="w-[115px] whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">TEMPS</th>}
                {customFields.map((f) => (
                  <th key={f.id} className="whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    {f.name.toUpperCase()}
                  </th>
                ))}
                <Th label="CRÉÉE LE" sortKey="createdAt" sort={sort} onSort={toggleSort} className="w-[105px]" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {isLoading && (
                <tr><td colSpan={colCount} className="px-3 py-10 text-center text-xs text-zinc-400">Chargement…</td></tr>
              )}
              {!isLoading && !visible.length && (
                <tr><td colSpan={colCount} className="px-3 py-10 text-center text-xs text-zinc-400">Aucune tâche ne correspond aux filtres.</td></tr>
              )}
              {visible.map((t) => {
                const progress = timeProgress(t.loggedMin ?? 0, t.estimateMin);
                const dueLabel = formatDue(t.dueDate);
                const overdue = isPastDue(t.dueDate) && !isTerminalCategory(t.status?.category);
                const ownerName = aux?.users.find((u) => u.id === t.ownerId)?.name;
                return (
                  <tr key={t.id} className="group transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => onOpenTask(t.id)}
                        className="text-left text-[13px] font-medium text-zinc-800 hover:text-zinc-950 hover:underline dark:text-zinc-100 dark:hover:text-white"
                      >
                        <span className="mr-1.5 font-mono text-[11px] font-normal text-zinc-400">#{t.number}</span>
                        <span className={cn(t.archivedAt && "text-zinc-400 line-through opacity-70 dark:text-zinc-500")}>{t.title}</span>
                      </button>
                      {t.tags.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {t.tags.map((tag) => (
                            <span key={tag.id} className="rounded px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: `${tag.color}20`, color: tag.color }}>
                              {tag.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <StatusCell task={t} statuses={statuses} readOnly={readOnly} onChange={(statusId) => patch.mutate({ taskId: t.id, data: { statusId } })} />
                    </td>
                    <td className="px-3 py-2">
                      <PriorityCell task={t} readOnly={readOnly} onChange={(priority) => patch.mutate({ taskId: t.id, data: { priority } })} />
                    </td>
                    <td className="px-3 py-2">
                      <AssigneesCell
                        task={t}
                        users={aux?.users ?? []}
                        readOnly={readOnly}
                        onChange={(ids) => patch.mutate({ taskId: t.id, data: { assigneeIds: ids } })}
                      />
                    </td>
                    <td className="px-3 py-2 text-xs text-zinc-600 dark:text-zinc-300">
                      <span className="block max-w-[135px] truncate" title={ownerName ?? ""}>
                        {ownerName ?? <span className="text-zinc-400">—</span>}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <DueDateCell
                        task={t}
                        readOnly={readOnly}
                        onChange={(dueDate) => patch.mutate({ taskId: t.id, data: { dueDate } })}
                        label={dueLabel}
                        overdue={overdue}
                      />
                    </td>
                    {epicsEnabled && (
                      <td className="px-3 py-2 text-xs text-zinc-600 dark:text-zinc-300">
                        <span className="block max-w-[130px] truncate" title={t.epic?.title ?? ""}>
                          {t.epic?.title ?? <span className="text-zinc-400">—</span>}
                        </span>
                      </td>
                    )}
                    {milestonesEnabled && (
                      <td className="px-3 py-2 text-xs text-zinc-600 dark:text-zinc-300">
                        {t.milestone ? (
                          <span className="inline-flex max-w-[135px] items-center gap-1 truncate" title={t.milestone.title}>
                            <Diamond size={10} style={{ color: t.milestone.color ?? "#71717a" }} fill={t.milestone.color ?? "#71717a"} className="shrink-0" />
                            <span className="truncate">{t.milestone.title}</span>
                          </span>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                    )}
                    {timeEnabled && (
                      <td className="px-3 py-2">
                        {(t.loggedMin > 0 || t.estimateMin) ? (
                          <span className={cn(
                            "inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums",
                            progress.overrun
                              ? "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300"
                              : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
                          )}>
                            <Clock size={11} />
                            {formatDuration(t.loggedMin)}
                            {t.estimateMin ? ` / ${formatDuration(t.estimateMin)}` : ""}
                          </span>
                        ) : (
                          <span className="text-xs text-zinc-300 dark:text-zinc-600">—</span>
                        )}
                      </td>
                    )}
                    {customFields.map((f) => {
                      const row = t.fieldValues?.find((v) => v.fieldId === f.id);
                      const val = extractFieldValue(f.type, row);
                      let display = "—";
                      if (val !== null && val !== undefined) {
                        if (f.type === "BOOLEAN") display = val ? "Oui" : "Non";
                        else if (f.type === "DATE") display = formatCustomDate(val);
                        else if (f.type === "USER") display = aux?.users.find((u) => u.id === val)?.name ?? String(val);
                        else display = String(val);
                      }
                      return (
                        <td
                          key={f.id}
                          className={cn(
                            "px-3 py-2 text-xs text-zinc-600 dark:text-zinc-300",
                            f.type === "DATE" && "whitespace-nowrap tabular-nums",
                          )}
                        >
                          <span className="block max-w-[160px] truncate" title={display}>{display}</span>
                        </td>
                      );
                    })}
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] tabular-nums text-zinc-400">{shortDate(t.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!readOnly && (
          <div className="border-t border-zinc-100 px-3 py-1.5 dark:border-zinc-800">
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const title = quickTitle.trim();
                if (!title || quickAdd.isPending) return;
                quickAdd.mutate(title);
              }}
            >
              <Plus size={14} className="shrink-0 text-zinc-400" />
              <input
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                placeholder="Ajouter une tâche…"
                aria-label="Ajouter une tâche"
                className="h-8 min-w-0 flex-1 border-0 bg-transparent px-0 py-0 text-xs text-zinc-700 outline-none placeholder:text-zinc-400 focus:ring-0 dark:bg-transparent dark:text-zinc-200"
              />
              {quickTitle.trim() && (
                <button
                  type="submit"
                  disabled={quickAdd.isPending}
                  className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                >
                  {quickAdd.isPending && <Loader2 size={11} className="animate-spin" />}
                  {quickAdd.isPending ? "Ajout…" : "Créer"}
                </button>
              )}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

function StatusCell({
  task, statuses, readOnly, onChange,
}: {
  task: Task; statuses: Status[]; readOnly: boolean; onChange: (statusId: string) => void;
}) {
  const current = statuses.find((s) => s.id === task.statusId) ?? task.status;
  return (
    <label className={cn(
      "inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 transition-colors",
      !readOnly && "cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-800",
    )}>
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: current?.color ?? "#a1a1aa" }} aria-hidden="true" />
      <select
        className="min-h-7 min-w-0 max-w-[125px] cursor-pointer appearance-none border-0 bg-transparent px-0 py-1 text-xs font-medium leading-normal text-zinc-700 outline-none focus:ring-0 disabled:cursor-default dark:bg-transparent dark:text-zinc-200"
        disabled={readOnly}
        value={task.statusId}
        onChange={(e) => onChange(e.target.value)}
        aria-label={`Statut de ${task.title}`}
        title={current?.name}
      >
        {statuses.map((s) => <option key={s.id} value={s.id} className={OPTION_CLASS}>{s.name}</option>)}
      </select>
    </label>
  );
}

function PriorityCell({
  task, readOnly, onChange,
}: {
  task: Task; readOnly: boolean; onChange: (priority: string) => void;
}) {
  const style = PRIORITY_STYLE[task.priority] ?? PRIORITY_STYLE.NONE;
  const isNone = task.priority === "NONE";
  return (
    <label className={cn(
      "inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 transition-colors",
      !readOnly && "cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-800",
    )}>
      {!isNone && <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", style.dot)} aria-hidden="true" />}
      <select
        className={cn(
          "min-h-7 min-w-0 max-w-[100px] cursor-pointer appearance-none border-0 bg-transparent px-0 py-1 text-xs font-medium leading-normal outline-none focus:ring-0 disabled:cursor-default dark:bg-transparent",
          style.text,
        )}
        disabled={readOnly}
        value={task.priority}
        onChange={(e) => onChange(e.target.value)}
        aria-label={`Priorité de ${task.title}`}
      >
        {(["URGENT", "HIGH", "NORMAL", "LOW", "NONE"] as const).map((p) => (
          <option key={p} value={p} className={OPTION_CLASS}>
            {p === "NONE" ? "—" : PRIORITY_STYLE[p].label}
          </option>
        ))}
      </select>
    </label>
  );
}

function DueDateCell({
  task, readOnly, onChange, label, overdue,
}: {
  task: Task; readOnly: boolean; onChange: (iso: string | null) => void; label: string | null; overdue: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const value = task.dueDate ? task.dueDate.slice(0, 10) : "";

  const openPicker = () => {
    const el = inputRef.current;
    if (!el || readOnly) return;
    const withPicker = el as HTMLInputElement & { showPicker?: () => void };
    if (typeof withPicker.showPicker === "function") {
      try { withPicker.showPicker(); return; } catch {}
    }
    el.focus();
    el.click();
  };

  return (
    <div className="group/due relative inline-flex items-center gap-1">
      {label ? (
        <button
          type="button"
          disabled={readOnly}
          onClick={openPicker}
          className={cn(
            "whitespace-nowrap rounded px-1.5 py-0.5 text-xs tabular-nums transition-colors",
            overdue ? "font-medium text-red-600 dark:text-red-400" : "text-zinc-600 dark:text-zinc-300",
            !readOnly && "hover:bg-zinc-100 dark:hover:bg-zinc-800",
          )}
          title={overdue ? "Échéance dépassée — cliquer pour modifier" : "Cliquer pour modifier l'échéance"}
        >
          {label}
        </button>
      ) : (
        <button
          type="button"
          disabled={readOnly}
          onClick={openPicker}
          className={cn(
            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-zinc-400 transition-opacity",
            !readOnly && "opacity-0 hover:bg-zinc-100 hover:text-zinc-600 focus-visible:opacity-100 group-hover:opacity-100 group-hover/due:opacity-100 dark:hover:bg-zinc-800 dark:hover:text-zinc-300",
          )}
          aria-label={`Définir une échéance pour ${task.title}`}
          title="Définir une échéance"
        >
          <Calendar size={13} />
        </button>
      )}
      <input
        ref={inputRef}
        className="pointer-events-none absolute inset-0 h-0 w-0 border-0 opacity-0"
        disabled={readOnly}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value ? new Date(`${e.target.value}T12:00:00Z`).toISOString() : null)}
        aria-label={`Échéance de ${task.title}`}
        tabIndex={-1}
      />
      {value && !readOnly && (
        <button
          type="button"
          onClick={() => onChange(null)}
          className="rounded p-0.5 text-zinc-400 opacity-0 transition-opacity hover:bg-zinc-100 hover:text-zinc-700 focus-visible:opacity-100 group-hover:opacity-100 group-hover/due:opacity-100 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          aria-label={`Retirer l'échéance de ${task.title}`}
          title="Retirer l'échéance"
        >
          <X size={11} />
        </button>
      )}
    </div>
  );
}

function AssigneesCell({
  task, users, readOnly, onChange,
}: {
  task: Task; users: { id: string; name: string }[]; readOnly: boolean;
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<{ top: number; left: number; openUp: boolean }>({ top: 0, left: 0, openUp: false });
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const ids = task.assignees.map((a) => a.userId);
  const selected = ids.map((uid) => users.find((u) => u.id === uid)).filter((u): u is { id: string; name: string } => !!u);
  const names = selected.map((u) => u.name).join(", ");

  const updatePos = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const panelH = 320;
    const openUp = window.innerHeight - r.bottom < panelH && r.top > panelH / 2;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - 272);
    const top = openUp ? r.top - 6 : r.bottom + 6;
    setPos({ top, left, openUp });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const onScroll = () => updatePos();
    const onResize = () => updatePos();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || btnRef.current?.contains(target)) return;
      setOpen(false);
      setQuery("");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setQuery("");
        btnRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) => u.name.toLowerCase().includes(q));
  }, [users, query]);

  const toggle = (userId: string) => {
    if (readOnly) return;
    onChange(ids.includes(userId) ? ids.filter((uid) => uid !== userId) : [...ids, userId]);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={readOnly}
        onClick={() => {
          if (readOnly) return;
          setOpen((v) => {
            if (v) setQuery("");
            return !v;
          });
        }}
        className={cn(
          "group/assignees inline-flex min-h-7 items-center gap-1.5 rounded-md px-1 py-0.5 text-left transition-colors",
          !readOnly && "hover:bg-zinc-100 dark:hover:bg-zinc-800",
          readOnly && "cursor-default",
        )}
        aria-label={`Assignés de ${task.title}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={names || "Assigner un collaborateur"}
      >
        {selected.length > 0 ? (
          <span className="flex items-center">
            {selected.slice(0, 3).map((u, i) => (
              <span
                key={u.id}
                className={cn(
                  "inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-[9px] font-semibold dark:border-zinc-900",
                  avatarTone(u.id),
                  i > 0 && "-ml-1.5",
                )}
                title={u.name}
              >
                {initials(u.name)}
              </span>
            ))}
            {selected.length > 3 && (
              <span className="-ml-1.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-white bg-zinc-100 px-1 text-[9px] font-semibold text-zinc-600 dark:border-zinc-900 dark:bg-zinc-800 dark:text-zinc-300">
                +{selected.length - 3}
              </span>
            )}
          </span>
        ) : (
          <span className={cn(
            "inline-flex items-center gap-1 text-xs text-zinc-400 transition-opacity",
            !readOnly && !open && "opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-hover/assignees:opacity-100",
            readOnly && "opacity-50",
          )}>
            {readOnly ? "—" : <><UserPlus size={13} /> <span>Assigner</span></>}
          </span>
        )}
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={panelRef}
          role="listbox"
          aria-label="Sélection des assignés"
          className="fixed z-[80] w-64 rounded-lg border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
          style={{ top: pos.top, left: pos.left, transform: pos.openUp ? "translateY(-100%)" : undefined }}
        >
          <div className="border-b border-zinc-100 p-2 dark:border-zinc-800">
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rechercher un membre…"
                aria-label="Rechercher un membre"
                className="h-8 w-full rounded-md border border-zinc-200 bg-white py-1 pl-9 pr-2 text-xs text-zinc-800 outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-500"
              />
            </div>
          </div>
          <div className="max-h-56 overflow-y-auto p-1">
            {filtered.map((u) => {
              const checked = ids.includes(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  onClick={() => toggle(u.id)}
                  className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <span className={cn("inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold", avatarTone(u.id))}>
                    {initials(u.name)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-zinc-700 dark:text-zinc-200">{u.name}</span>
                  {checked && <Check size={14} className="shrink-0 text-zinc-900 dark:text-zinc-100" />}
                </button>
              );
            })}
            {!filtered.length && <p className="px-2 py-4 text-center text-xs text-zinc-400">Aucun membre trouvé.</p>}
          </div>
          {ids.length > 0 && (
            <div className="border-t border-zinc-100 p-1 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => { onChange([]); setQuery(""); }}
                className="w-full rounded-md px-2 py-1.5 text-left text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                Tout retirer
              </button>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

function Th({
  label, sortKey, sort, onSort, className,
}: {
  label: string; sortKey: SortKey; sort: Sort; onSort: (key: SortKey, additive: boolean) => void; className?: string;
}) {
  const entry = sort.find((s) => s.key === sortKey);
  const index = sort.findIndex((s) => s.key === sortKey);
  const active = !!entry;
  return (
    <th className={cn("whitespace-nowrap px-3 py-2.5", className)}>
      <button
        type="button"
        onClick={(e) => onSort(sortKey, e.shiftKey)}
        className={cn(
          "inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider transition-colors",
          active ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
        )}
        title="Trier (Maj + clic pour un tri multi-colonnes)"
        aria-label={`Trier par ${label.toLowerCase()}${active ? (entry.dir === "asc" ? ", ordre croissant" : ", ordre décroissant") : ""}`}
      >
        <span>{label}</span>
        {active && sort.length > 1 && (
          <span className="rounded bg-zinc-200 px-1 text-[9px] font-semibold text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200">
            {index + 1}
          </span>
        )}
        {entry?.dir === "asc"
          ? <ArrowUp size={12} className="text-zinc-900 dark:text-zinc-100" />
          : entry?.dir === "desc"
            ? <ArrowDown size={12} className="text-zinc-900 dark:text-zinc-100" />
            : <ArrowDown size={12} className="opacity-30" />}
      </button>
    </th>
  );
}

function compare(a: Task, b: Task, key: SortKey, aux?: Aux): number {
  const value = (t: Task): string => {
    switch (key) {
      case "title": return t.title.toLowerCase();
      case "status": return t.status?.name?.toLowerCase() ?? "";
      case "priority": return String(PRIORITY_ORDER[t.priority] ?? 9).padStart(2, "0");
      case "assignees": return t.assignees.map((x) => aux?.users.find((u) => u.id === x.userId)?.name ?? "").join(", ").toLowerCase();
      case "owner": return (aux?.users.find((u) => u.id === t.ownerId)?.name ?? "").toLowerCase();
      case "dueDate": return t.dueDate ?? "9999";
      case "createdAt": return t.createdAt;
    }
  };
  return value(a).localeCompare(value(b), "fr");
}

function normalizePatch(data: Record<string, unknown>, statuses: Status[]): Partial<Task> {
  const out: Partial<Task> = {};
  if (typeof data.statusId === "string") {
    const status = statuses.find((s) => s.id === data.statusId);
    if (status) out.status = { id: status.id, name: status.name, color: status.color, category: status.category };
    out.statusId = data.statusId;
  }
  if (typeof data.priority === "string") out.priority = data.priority;
  if (typeof data.dueDate === "string" || data.dueDate === null) out.dueDate = data.dueDate as string | null;
  if (Array.isArray(data.assigneeIds)) {
    out.assignees = (data.assigneeIds as string[]).map((userId) => ({ userId }));
  }
  return out;
}
