"use client";

import { useEffect, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  rectIntersection,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive, ArchiveRestore, ArrowDownToLine, ArrowLeft, ArrowRight, Ban, CalendarDays,
  CheckCircle2, Circle, CircleDot, Diamond, EyeOff, Flag, Loader2, MoreHorizontal, Pencil, Play, Plus,
  Tag as TagIcon, Trash2, X,
} from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { isTerminal, nextCompletedAt } from "@/lib/archive";
import { placeAmongNeighbors, planColumnReorder } from "@/lib/board-drop";
import { byRank, rankForNeighbors } from "@/lib/rank";
import { categoryLabel } from "@/lib/settings-labels";
import { isOverdue, priorityLabel, shortDate } from "@/lib/labels";
import { cn } from "@/lib/utils";

type Task = {
  id: string; number: number; title: string; statusId: string; rank: string;
  archivedAt?: string | null; completedAt?: string | null; priority: string;
  startDate?: string | null; dueDate?: string | null; epicId?: string | null;
  milestoneId?: string | null;
  ownerId?: string; assignees: { userId: string }[];
  tags: { id: string; name: string; color: string }[];
  epic?: { id: string; title: string } | null;
  milestone?: { id: string; title: string; dueDate: string; status: string; color: string | null } | null;
};
type Status = {
  id: string; name: string; color: string; category: string; position: number;
  description?: string | null; wipLimit?: number | null;
};
type Aux = {
  users: { id: string; name: string }[];
  tags: { id: string; name: string; color: string }[];
  epics: { id: string; title: string }[];
  milestones: { id: string; title: string; dueDate: string; status: string; color: string | null }[];
};
type Data = { statuses: Status[]; tasks: Task[]; project?: { epicsEnabled?: boolean; milestonesEnabled?: boolean; depsEnabled?: boolean } };
type ArchivedTask = { id: string; number: number; title: string; archivedAt: string; status: { name: string; color: string } };

const RECENT_LIMIT = 20;
type ColumnData = { type: "column" };
type CardData = { type: "card"; statusId: string; terminal: boolean };

/** Deux modes : colonne cible seule sur une autre colonne, cartes filtrées dans la colonne d'origine. */
const collisionDetection: CollisionDetection = (args) => {
  const columns = args.droppableContainers.filter((c) => (c.data.current as ColumnData | undefined)?.type === "column");
  if (!columns.length) return [];
  const columnArgs = { ...args, droppableContainers: columns };
  const pointerHits = pointerWithin(columnArgs);
  const target = (pointerHits.length ? pointerHits : rectIntersection(columnArgs))[0];
  if (!target) return [];
  const activeData = args.active.data.current as CardData | undefined;
  if (!activeData || String(target.id) !== activeData.statusId) return [target];
  if (activeData.terminal) return [];
  const cards = args.droppableContainers.filter((c) => {
    const data = c.data.current as CardData | undefined;
    return data?.type === "card" && data.statusId === activeData.statusId;
  });
  return closestCenter({ ...args, droppableContainers: cards });
};

type IconProps = { size?: number; className?: string; style?: React.CSSProperties };
const CATEGORY_ICONS: Record<string, React.ComponentType<IconProps>> = {
  BACKLOG: CircleDot, UNSTARTED: Circle, STARTED: Play, COMPLETED: CheckCircle2, CANCELED: Ban,
};

export default function Board({
  id,
  readOnly,
  canManage,
  archiveTick,
  onOpenTask,
}: {
  id: string;
  readOnly: boolean;
  canManage: boolean;
  archiveTick: number;
  onOpenTask: (taskId: string | null) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ["board", id];
  const url = `/api/projects/${id}`;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [dragId, setDragId] = useState<string | null>(null);
  const [overColumnId, setOverColumnId] = useState<string | null>(null);
  const [archivesOpen, setArchivesOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showHidden, setShowHidden] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ kind: "edit" | "wip" | "delete"; status: Status; count?: number } | null>(null);
  const [filter, setFilter] = useState({ q: "", assignee: "", priority: "", tag: "", epic: "", milestone: "" });
  const [groupBy, setGroupBy] = useState<"none" | "assignee" | "priority" | "epic">("none");

  const { data, isError } = useQuery({
    queryKey: key,
    queryFn: async (): Promise<Data> => {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error();
      const json = (await r.json()) as Data;
      return { statuses: json.statuses, tasks: [...json.tasks].sort(byRank), project: json.project };
    },
  });
  const { data: aux } = useQuery({
    queryKey: ["board-aux", id],
    queryFn: async (): Promise<Aux> => {
      const [users, tags, epics, milestones] = await Promise.all([
        fetch(`/api/projects/${id}/collaborators`).then((r) => r.json()),
        fetch(`/api/projects/${id}/tags`).then((r) => r.json()),
        fetch(`/api/projects/${id}/epics`).then((r) => r.json()),
        fetch(`/api/projects/${id}/milestones`).then((r) => (r.ok ? r.json() : { milestones: [] })).catch(() => ({ milestones: [] })),
      ]);
      return {
        users: users.users ?? [],
        tags: tags.tags ?? [],
        epics: epics.epics ?? [],
        milestones: milestones.milestones ?? [],
      };
    },
  });
  const { data: archives } = useQuery({
    queryKey: ["archives", id],
    enabled: archivesOpen,
    queryFn: async (): Promise<ArchivedTask[]> => {
      const r = await fetch(`/api/projects/${id}/archive`, { cache: "no-store" });
      if (!r.ok) throw new Error();
      return ((await r.json()).tasks ?? []) as ArchivedTask[];
    },
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["archives", id] });
    void qc.invalidateQueries({ queryKey: ["board-aux", id] });
    void qc.invalidateQueries({ queryKey: ["milestones", id] });
    void qc.invalidateQueries({ queryKey: ["project-overview", id] });
  };

  const move = useMutation({
    mutationFn: async (v: { taskId: string; statusId: string; beforeId: string | null; afterId: string | null; rank: string }) => {
      const r = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ taskId: v.taskId, statusId: v.statusId, beforeId: v.beforeId, afterId: v.afterId }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error || "Erreur");
    },
    onMutate: async ({ taskId, statusId, beforeId, afterId, rank }) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<Data>(key);
      const moved = previous?.tasks.find((t) => t.id === taskId);
      if (!previous || !moved) return { previous };
      const categories = new Map(previous.statuses.map((s) => [s.id, s.category]));
      const nextCompleted = nextCompletedAt(
        moved.statusId,
        statusId,
        categories,
        moved.completedAt ? new Date(moved.completedAt) : null,
        new Date(),
      );
      const column = placeAmongNeighbors(
        previous.tasks.filter((t) => t.statusId === statusId),
        { ...moved, statusId, rank, completedAt: nextCompleted ? nextCompleted.toISOString() : null },
        beforeId,
        afterId,
      );
      qc.setQueryData<Data>(key, {
        ...previous,
        tasks: [...previous.tasks.filter((t) => t.statusId !== statusId && t.id !== taskId), ...column],
      });
      return { previous };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous);
      toast.error((e as Error).message || "La modification n’a pas été enregistrée.");
    },
    onSettled: refresh,
  });

  const add = useMutation({
    mutationFn: async (v: { statusId: string; title: string }) => {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify(v),
      });
      if (!r.ok) throw new Error("Ajout impossible");
    },
    onError: (e) => toast.error((e as Error).message || "Ajout impossible."),
    onSettled: refresh,
  });

  const archiveAll = useMutation({
    mutationFn: async (statusId: string) => {
      const r = await fetch(`/api/projects/${id}/statuses/${statusId}/archive`, {
        method: "POST", headers: { Origin: window.location.origin },
      });
      if (!r.ok) throw new Error("Archivage impossible");
      return (await r.json()) as { count: number };
    },
    onSuccess: (res) => toast.success(`${res.count} tâche(s) archivée(s).`),
    onError: (e) => toast.error((e as Error).message || "Archivage impossible."),
    onSettled: refresh,
  });

  const restore = useMutation({
    mutationFn: async (taskId: string) => {
      const r = await fetch(`/api/projects/${id}/archive`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ taskId }),
      });
      if (!r.ok) throw new Error("Restauration impossible");
    },
    onSuccess: () => toast.success("Tâche restaurée."),
    onError: (e) => toast.error((e as Error).message || "Restauration impossible."),
    onSettled: refresh,
  });

  const patchStatus = useMutation({
    mutationFn: async (v: { statusId: string; data: Record<string, unknown> }) => {
      const r = await fetch(`/api/projects/${id}/statuses/${v.statusId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify(v.data),
      });
      if (!r.ok) throw new Error("Modification impossible");
    },
    onSuccess: () => toast.success("Colonne mise à jour."),
    onError: (e) => toast.error((e as Error).message || "Modification impossible."),
    onSettled: () => { setDialog(null); refresh(); },
  });

  const deleteStatus = useMutation({
    mutationFn: async (v: { statusId: string; targetStatusId: string | null }) => {
      const r = await fetch(`/api/projects/${id}/statuses/${v.statusId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ targetStatusId: v.targetStatusId }),
      });
      if (!r.ok) {
        const msg = (await r.json().catch(() => null)) as { error?: string } | null;
        throw new Error(msg?.error || "Suppression impossible");
      }
    },
    onSuccess: () => toast.success("Colonne supprimée."),
    onError: (e) => toast.error((e as Error).message || "Suppression impossible."),
    onSettled: () => { setDialog(null); refresh(); },
  });

  useEffect(() => {
    if (window.location.hash === "#archives") {
      setArchivesOpen(true);
      setTimeout(() => document.getElementById("archives")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    }
  }, []);

  useEffect(() => {
    if (archiveTick > 0) {
      setArchivesOpen((prev) => {
        const next = !prev;
        if (next) setTimeout(() => document.getElementById("archives")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
        return next;
      });
    }
  }, [archiveTick]);

  // Synchronisation temps réel SSE : mise en file d'attente pendant tout drag-and-drop actif.
  useRealtimeSync({
    url: `${url}/events`,
    paused: dragId !== null || move.isPending,
    onSync: () => {
      refresh();
      void qc.invalidateQueries({ queryKey: ["project-tasks", id] });
      void qc.invalidateQueries({ queryKey: ["task-templates", id] });
    },
  });

  const filteredTasks = useMemo(() => {
    let list = data?.tasks ?? [];
    if (filter.q.trim()) {
      const q = filter.q.trim().toLowerCase();
      list = list.filter((t) => t.title.toLowerCase().includes(q) || String(t.number).includes(q));
    }
    if (filter.assignee) list = list.filter((t) => t.assignees.some((a) => a.userId === filter.assignee) || t.ownerId === filter.assignee);
    if (filter.priority) list = list.filter((t) => t.priority === filter.priority);
    if (filter.tag) list = list.filter((t) => t.tags.some((tag) => tag.id === filter.tag));
    if (filter.epic) list = list.filter((t) => t.epicId === filter.epic);
    if (filter.milestone) list = list.filter((t) => t.milestoneId === filter.milestone);
    return list;
  }, [data?.tasks, filter]);

  const tasksByStatus = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const s of data?.statuses ?? []) map.set(s.id, []);
    for (const t of filteredTasks) {
      const list = map.get(t.statusId) ?? [];
      list.push(t);
      map.set(t.statusId, list);
    }
    if (!move.isPending) for (const list of map.values()) list.sort(byRank);
    return map;
  }, [data?.statuses, filteredTasks, move.isPending]);

  const groupKey = (t: Task): string => {
    if (groupBy === "priority") return t.priority;
    if (groupBy === "epic") return t.epicId ?? "sans-epic";
    if (groupBy === "assignee") return t.assignees[0]?.userId ?? t.ownerId ?? "sans-assigne";
    return "";
  };
  const groupLabel = (key: string): string => {
    if (groupBy === "priority") return priorityLabel(key);
    if (groupBy === "epic") return aux?.epics.find((e) => e.id === key)?.title ?? "Sans Epic";
    if (groupBy === "assignee") return key === "sans-assigne" ? "Sans assigné" : aux?.users.find((u) => u.id === key)?.name ?? "Sans assigné";
    return "";
  };

  function onDragStart({ active }: DragStartEvent) {
    if (readOnly || !data) return;
    const activeId = String(active.id);
    if (data.tasks.some((t) => t.id === activeId)) setDragId(activeId);
  }
  function onDragOver({ active, over }: DragOverEvent) {
    if (!data || readOnly) return;
    const activeTask = data.tasks.find((t) => t.id === String(active.id));
    if (!activeTask) return;
    const overId = over ? String(over.id) : null;
    const overTask = overId ? data.tasks.find((t) => t.id === overId) : null;
    const columnId = overTask?.statusId ?? overId;
    const valid = columnId && data.statuses.some((s) => s.id === columnId);
    setOverColumnId(valid && columnId !== activeTask.statusId ? columnId : null);
  }
  function onDragEnd({ active, over }: DragEndEvent) {
    const activeId = String(active.id);
    setDragId(null);
    setOverColumnId(null);
    if (!over || !data || readOnly) return;
    const original = data.tasks.find((t) => t.id === activeId);
    if (!original) return;
    const overId = String(over.id);
    const overTask = data.tasks.find((t) => t.id === overId);
    const targetId = overTask?.statusId ?? overId;
    const target = data.statuses.find((s) => s.id === targetId);
    if (!target) return;
    if (targetId === original.statusId) {
      if (isTerminal(target.category) || !overTask) return;
      const column = data.tasks.filter((t) => t.statusId === original.statusId).sort(byRank);
      const plan = planColumnReorder(column, column.findIndex((t) => t.id === activeId), column.findIndex((t) => t.id === overTask.id));
      if (plan) move.mutate({ taskId: activeId, statusId: targetId, ...plan });
      return;
    }
    const column = data.tasks.filter((t) => t.statusId === targetId).sort(byRank);
    move.mutate({
      taskId: activeId, statusId: targetId, beforeId: null, afterId: column[0]?.id ?? null,
      rank: rankForNeighbors(column, null, column[0]?.rank ?? null),
    });
  }

  if (isError) return <p className="mt-4 text-red-600">Impossible de charger le projet. Rechargez la page.</p>;
  if (!data) return <p className="mt-4 text-zinc-500">Chargement…</p>;
  const dragged = dragId ? data.tasks.find((t) => t.id === dragId) : undefined;
  const visibleStatuses = data.statuses.filter((s) => !hidden.has(s.id) || showHidden);
  const epicsEnabled = !!data.project?.epicsEnabled;
  const milestonesEnabled = !!data.project?.milestonesEnabled;

  return (
    <DndContext sensors={sensors} collisionDetection={collisionDetection} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => { setDragId(null); setOverColumnId(null); }}>
      {/* Filtres rapides et regroupement */}
      <section className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 bg-white p-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-label="Filtres du tableau">
        <input value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} placeholder="Rechercher une tâche…" aria-label="Rechercher une tâche" className="min-w-44 flex-1" />
        <select value={filter.assignee} onChange={(e) => setFilter({ ...filter, assignee: e.target.value })} aria-label="Filtrer par assigné" className="w-auto min-w-28">
          <option value="">Assignés</option>
          {aux?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <select value={filter.priority} onChange={(e) => setFilter({ ...filter, priority: e.target.value })} aria-label="Filtrer par priorité" className="w-auto min-w-28">
          <option value="">Priorités</option>
          {["URGENT", "HIGH", "NORMAL", "LOW", "NONE"].map((p) => <option key={p} value={p}>{priorityLabel(p)}</option>)}
        </select>
        <select value={filter.tag} onChange={(e) => setFilter({ ...filter, tag: e.target.value })} aria-label="Filtrer par étiquette" className="w-auto min-w-28">
          <option value="">Étiquettes</option>
          {aux?.tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        {epicsEnabled && (
          <select value={filter.epic} onChange={(e) => setFilter({ ...filter, epic: e.target.value })} aria-label="Filtrer par Epic" className="w-auto min-w-28">
            <option value="">Epics</option>
            {aux?.epics.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
          </select>
        )}
        {milestonesEnabled && (
          <select value={filter.milestone} onChange={(e) => setFilter({ ...filter, milestone: e.target.value })} aria-label="Filtrer par jalon" className="w-auto min-w-28">
            <option value="">Jalons</option>
            {aux?.milestones.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select>
        )}
        <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)} aria-label="Regrouper les tâches" className="w-auto min-w-36">
          <option value="none">Grouper : Aucun</option>
          <option value="assignee">Par assigné</option>
          <option value="priority">Par priorité</option>
          {epicsEnabled && <option value="epic">Par Epic</option>}
        </select>
        {hidden.size > 0 && (
          <button type="button" onClick={() => setShowHidden((v) => !v)} className="rounded-md border border-zinc-300 px-2 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
            {showHidden ? "Masquer" : "Afficher"} {hidden.size} colonne(s) masquée(s)
          </button>
        )}
      </section>

      {archivesOpen && (
        <section id="archives" className="mt-3 scroll-mt-20 rounded-lg border border-zinc-200 bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-label="Archives du projet">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><ArchiveRestore size={15} /> Tâches archivées {archives?.length ? `(${archives.length})` : ""}</h2>
            <button type="button" onClick={() => setArchivesOpen(false)} aria-label="Fermer les archives" className="inline-flex h-6 w-6 items-center justify-center rounded text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
              <X size={14} />
            </button>
          </div>
          {!archives?.length && <p className="text-xs text-zinc-500">Aucune tâche archivée.</p>}
          <ul className="space-y-1">
            {archives?.map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-md bg-zinc-50 px-2 py-1.5 text-xs dark:bg-zinc-800/50">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.status.color }} />
                <span className="font-mono text-zinc-500">#{t.number}</span>
                <span className="flex-1 truncate text-zinc-700 dark:text-zinc-200">{t.title}</span>
                <span className="text-zinc-400">{t.status.name}</span>
                {!readOnly && (
                  <button type="button" disabled={restore.isPending} onClick={() => restore.mutate(t.id)} className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-700">
                    <ArchiveRestore size={13} /> Restaurer
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-4 flex items-start gap-3.5 overflow-x-auto pb-4">
        {visibleStatuses.map((s) => {
          const position = data.statuses.findIndex((x) => x.id === s.id);
          const all = tasksByStatus.get(s.id) ?? [];
          const terminal = isTerminal(s.category);
          const showAll = expanded.has(s.id);
          const shown = terminal && !showAll ? all.slice(0, RECENT_LIMIT) : all;
          const hiddenCount = all.length - shown.length;
          const overWip = s.wipLimit != null && all.length > s.wipLimit;
          return (
            <Column
              key={s.id}
              id={s.id}
              status={s}
              count={all.length}
              overWip={overWip}
              dropTarget={!!dragId && overColumnId === s.id}
              canManage={canManage}
              canWrite={!readOnly}
              isFirst={position === 0}
              isLast={position === data.statuses.length - 1}
              menuOpen={menu === s.id}
              onToggleMenu={() => setMenu(menu === s.id ? null : s.id)}
              onEdit={() => { setDialog({ kind: "edit", status: s }); setMenu(null); }}
              onWip={() => { setDialog({ kind: "wip", status: s }); setMenu(null); }}
              onHide={() => { setHidden((prev) => new Set(prev).add(s.id)); setShowHidden(true); setMenu(null); }}
              onAdd={(title) => add.mutate({ statusId: s.id, title })}
              onDelete={() => { setDialog({ kind: "delete", status: s, count: all.length }); setMenu(null); }}
              onArchiveAll={() => { setMenu(null); if (all.length && window.confirm(`Archiver ${all.length} tâche(s) de « ${s.name} » ?`)) archiveAll.mutate(s.id); }}
              onMove={(dir) => {
                setMenu(null);
                const target = dir === "left"
                  ? { beforeId: data.statuses[position - 2]?.id ?? null, afterId: data.statuses[position - 1]?.id ?? null }
                  : { beforeId: data.statuses[position + 1]?.id ?? null, afterId: data.statuses[position + 2]?.id ?? null };
                patchStatus.mutate({ statusId: s.id, data: target });
              }}
            >
              <SortableContext items={shown.map((t) => t.id)} strategy={verticalListSortingStrategy}>
                {(groupBy === "none" ? [{ key: "", label: "", tasks: shown }] : Object.entries(
                  shown.reduce<Record<string, Task[]>>((acc, t) => { (acc[groupKey(t)] ??= []).push(t); return acc; }, {}),
                ).map(([key, tasks]) => ({ key, label: groupLabel(key), tasks }))).map((group) => (
                  <div key={group.key || "all"} className="space-y-2">
                    {group.label && <p className="pt-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{group.label}</p>}
                    {group.tasks.map((t) => (
                      <Card
                        key={t.id}
                        task={t}
                        users={aux?.users ?? []}
                        epicsEnabled={epicsEnabled}
                        milestonesEnabled={milestonesEnabled}
                        category={s.category}
                        disabled={readOnly}
                        terminal={terminal}
                        dragging={!!dragId}
                        placeholder={dragId === t.id}
                        onOpen={() => onOpenTask(t.id)}
                      />
                    ))}
                  </div>
                ))}
              </SortableContext>
              {hiddenCount > 0 && (
                <button type="button" onClick={() => setExpanded((prev) => new Set(prev).add(s.id))} className="rounded-md border border-dashed border-zinc-300 px-2 py-1.5 text-xs text-zinc-500 hover:bg-zinc-200/50 dark:border-zinc-700 dark:hover:bg-zinc-800">
                  Afficher les {hiddenCount} autres
                </button>
              )}
              {showAll && all.length > RECENT_LIMIT && (
                <button type="button" onClick={() => setExpanded((prev) => { const next = new Set(prev); next.delete(s.id); return next; })} className="text-xs text-zinc-500 underline">Masquer les anciennes</button>
              )}
            </Column>
          );
        })}
      </div>

      <DragOverlay dropAnimation={null}>
        {dragged ? (
          <CardShell
            task={dragged}
            users={aux?.users ?? []}
            epicsEnabled={epicsEnabled}
            milestonesEnabled={milestonesEnabled}
            category={data.statuses.find((s) => s.id === dragged.statusId)?.category ?? "BACKLOG"}
            className="cursor-grabbing shadow-xl ring-1 ring-zinc-300 dark:ring-zinc-600"
          />
        ) : null}
      </DragOverlay>

      {dialog && (
        <StatusDialog
          key={`${dialog.status.id}-${dialog.kind}`}
          dialog={dialog}
          statuses={data.statuses}
          onClose={() => setDialog(null)}
          onEdit={(d) => patchStatus.mutate({ statusId: dialog.status.id, data: d })}
          onWip={(limit) => patchStatus.mutate({ statusId: dialog.status.id, data: { wipLimit: limit } })}
          onDelete={(targetStatusId) => deleteStatus.mutate({ statusId: dialog.status.id, targetStatusId })}
          busy={patchStatus.isPending || deleteStatus.isPending}
        />
      )}
    </DndContext>
  );
}

function Column({
  id, status, count, overWip, dropTarget, canManage, canWrite, isFirst, isLast, menuOpen,
  onToggleMenu, onEdit, onWip, onHide, onDelete, onArchiveAll, onMove, onAdd, children,
}: {
  id: string; status: Status; count: number; overWip: boolean; dropTarget: boolean;
  canManage: boolean; canWrite: boolean; isFirst: boolean; isLast: boolean; menuOpen: boolean;
  onToggleMenu: () => void; onEdit: () => void; onWip: () => void; onHide: () => void;
  onDelete: () => void; onArchiveAll: () => void; onMove: (dir: "left" | "right") => void;
  onAdd: (title: string) => void;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, data: { type: "column" } });
  const Icon = CATEGORY_ICONS[status.category] ?? Circle;
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const submit = () => {
    const value = title.trim();
    if (!value) return;
    onAdd(value);
    setTitle("");
  };
  return (
    <section ref={setNodeRef} className={cn(
      "flex min-h-64 w-80 shrink-0 flex-col gap-2 rounded-xl border p-2.5 transition-colors",
      dropTarget || isOver
        ? "border-zinc-400 bg-zinc-200/70 ring-1 ring-zinc-300 dark:border-zinc-500 dark:bg-white/[0.06] dark:ring-zinc-600"
        : "border-zinc-200/70 bg-zinc-100/75 dark:border-white/[0.06] dark:bg-white/[0.025]",
    )} aria-label={status.name}>
      <div className="relative border-t-2 pt-2" style={{ borderColor: status.color }}>
        <div className="flex items-start gap-2">
          <Icon size={15} className="mt-0.5 shrink-0" style={{ color: status.color }} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate font-semibold text-zinc-900 dark:text-zinc-100">{status.name}</h2>
              <span className={cn("rounded-full px-2 py-0.5 font-mono text-[11px] tabular-nums", overWip ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" : "bg-white/80 text-zinc-600 dark:bg-zinc-800/80 dark:text-zinc-300")}
                title={status.wipLimit ? `Limite WIP : ${status.wipLimit}` : undefined}>
                {status.wipLimit ? `${count} / ${status.wipLimit}` : count}
              </span>
            </div>
            {status.description?.trim() && status.description.trim().toLowerCase() !== status.name.trim().toLowerCase() && (
              <p className="mt-1 line-clamp-2 text-xs text-zinc-500 dark:text-zinc-400">{status.description}</p>
            )}
          </div>
          <div className="relative flex items-center gap-0.5">
            {canWrite && (
              <button type="button" onClick={() => setAdding((v) => !v)} aria-label={`Ajouter une tâche dans ${status.name}`} aria-expanded={adding} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-white">
                {adding ? <X size={15} /> : <Plus size={15} />}
              </button>
            )}
            {(canWrite || canManage) && (
              <button type="button" onClick={onToggleMenu} aria-label={`Options de ${status.name}`} aria-expanded={menuOpen} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-white"><MoreHorizontal size={16} /></button>
            )}
          </div>
        </div>
        {menuOpen && (
          <button type="button" className="fixed inset-0 z-10 cursor-default" aria-label="Fermer le menu de colonne" onClick={onToggleMenu} />
        )}
        {menuOpen && (
          <div className="absolute right-0 top-full z-20 mt-1 w-60 rounded-lg border border-zinc-200 bg-white p-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900" role="menu">
            <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Colonne</p>
            {canManage && <MenuItem icon={Pencil} label="Modifier les détails" onClick={onEdit} />}
            {canManage && <MenuItem icon={Flag} label="Définir une limite" onClick={onWip} />}
            <MenuItem icon={EyeOff} label="Masquer de la vue" onClick={onHide} />
            {canManage && <MenuItem icon={Trash2} label="Supprimer" danger onClick={onDelete} />}
            <p className="mt-1 border-t border-zinc-100 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:border-zinc-800">Tâches</p>
            {canWrite && <MenuItem icon={Archive} label="Tout archiver" onClick={onArchiveAll} />}
            <p className="mt-1 border-t border-zinc-100 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:border-zinc-800">Position</p>
            <MenuItem icon={ArrowLeft} label="Déplacer à gauche" onClick={() => onMove("left")} disabled={!canManage || isFirst} />
            <MenuItem icon={ArrowRight} label="Déplacer à droite" onClick={() => onMove("right")} disabled={!canManage || isLast} />
          </div>
        )}
        {dropTarget && (
          <span className="pointer-events-none absolute -top-2 left-1 inline-flex items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950">
            <ArrowDownToLine size={11} /> Dépôt en tête de colonne
          </span>
        )}
      </div>
      {adding && (
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titre de la tâche, puis Entrée" className="w-full" aria-label={`Nouvelle tâche dans ${status.name}`} />
        </form>
      )}
      {children}
    </section>
  );
}

function MenuItem({ icon: Icon, label, onClick, disabled, danger }: {
  icon: React.ComponentType<{ size?: number }>; label: string; onClick: () => void;
  disabled?: boolean; danger?: boolean;
}) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} className={cn(
      "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800",
      danger ? "text-red-600 dark:text-red-400" : "text-zinc-700 dark:text-zinc-200",
      disabled && "opacity-40",
    )}>
      <Icon size={14} /> {label}
    </button>
  );
}

function StatusDialog({ dialog, statuses, onClose, onEdit, onWip, onDelete, busy }: {
  dialog: { kind: "edit" | "wip" | "delete"; status: Status; count?: number };
  statuses: Status[];
  onClose: () => void;
  onEdit: (data: Record<string, unknown>) => void;
  onWip: (limit: number | null) => void;
  onDelete: (targetStatusId: string | null) => void;
  busy: boolean;
}) {
  const [name, setName] = useState(dialog.status.name);
  const [color, setColor] = useState(dialog.status.color);
  const [description, setDescription] = useState(dialog.status.description ?? "");
  const [category, setCategory] = useState(dialog.status.category);
  const [wip, setWip] = useState(String(dialog.status.wipLimit ?? ""));
  const [target, setTarget] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const needsTarget = dialog.kind === "delete" && (dialog.count ?? 0) > 0;
  const title = dialog.kind === "edit" ? "Modifier la colonne" : dialog.kind === "wip" ? "Limite WIP" : "Supprimer la colonne";
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="absolute inset-0" aria-label="Fermer" onClick={onClose} />
      <div className="relative w-full max-w-md space-y-3 rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between"><h2 className="font-semibold">{title}</h2><button type="button" onClick={onClose} aria-label="Fermer" className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"><X size={16} /></button></div>
        {dialog.kind === "edit" && (
          <>
            <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Nom du statut" className="w-full" />
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Couleur du statut" className="h-9 w-16 p-1" />
            <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Catégorie" className="w-full">
              {["BACKLOG", "UNSTARTED", "STARTED", "COMPLETED", "CANCELED"].map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
            </select>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Courte description (facultatif)" aria-label="Description" rows={2} className="w-full" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">Annuler</button>
              <button type="button" disabled={busy} onClick={() => onEdit({ name, color, category, description: description || null })} className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white">
                {busy && <Loader2 size={13} className="animate-spin" />} Enregistrer
              </button>
            </div>
          </>
        )}
        {dialog.kind === "wip" && (
          <>
            <p className="text-xs text-zinc-500">Laissez vide pour retirer la limite. Le compteur signalera tout dépassement.</p>
            <input type="number" min={1} max={999} value={wip} onChange={(e) => setWip(e.target.value)} aria-label="Limite WIP" className="w-full" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">Annuler</button>
              <button type="button" disabled={busy} onClick={() => onWip(wip ? Number(wip) : null)} className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white">
                {busy && <Loader2 size={13} className="animate-spin" />} Enregistrer
              </button>
            </div>
          </>
        )}
        {dialog.kind === "delete" && (
          <>
            <p className="text-sm text-zinc-700 dark:text-zinc-300">
              Supprimer « {dialog.status.name} » ?{needsTarget ? ` ${dialog.count} tâche(s) seront réaffectées vers le statut choisi.` : " Cette colonne est vide."}
            </p>
            {needsTarget && (
              <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Statut de réaffectation" className="w-full">
                <option value="">Choisir un statut cible</option>
                {statuses.filter((s) => s.id !== dialog.status.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">Annuler</button>
              <button type="button" disabled={busy || (needsTarget && !target)} onClick={() => onDelete(target || null)} className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-700 disabled:bg-zinc-200 disabled:text-zinc-400 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500">
                {busy && <Loader2 size={13} className="animate-spin" />} Supprimer
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function CardContent({ task, users, epicsEnabled, milestonesEnabled, category }: { task: Task; users: { id: string; name: string }[]; epicsEnabled: boolean; milestonesEnabled: boolean; category: string }) {
  const Icon = CATEGORY_ICONS[category] ?? Circle;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Icon size={13} className="shrink-0 text-zinc-400" />
        <span className="font-mono text-[11px] text-zinc-400">#{task.number}</span>
        <div className="ml-auto flex -space-x-1.5">
          {task.assignees.slice(0, 3).map((a) => {
            const name = users.find((u) => u.id === a.userId)?.name ?? "?";
            return <span key={a.userId} title={name} className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white bg-zinc-200 text-[9px] font-semibold text-zinc-800 dark:border-zinc-900 dark:bg-zinc-800 dark:text-zinc-200">{name.slice(0, 2).toUpperCase()}</span>;
          })}
          {task.assignees.length > 3 && <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white bg-zinc-100 text-[9px] text-zinc-500 dark:border-zinc-900 dark:bg-zinc-800">+{task.assignees.length - 3}</span>}
        </div>
      </div>
      <p className="line-clamp-3 text-sm leading-snug text-zinc-800 dark:text-zinc-100">{task.title}</p>
      <div className="flex flex-wrap items-center gap-1">
        {task.priority !== "NONE" && <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", priorityClassName(task.priority))}>{priorityLabel(task.priority)}</span>}
        {task.dueDate && <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] tabular-nums", isOverdue(task.dueDate) ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300")}><CalendarDays size={10} />{shortDate(task.dueDate)}</span>}
        {task.tags.slice(0, 2).map((tag) => <span key={tag.id} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]" style={{ backgroundColor: `${tag.color}22`, color: tag.color }}><TagIcon size={9} />{tag.name}</span>)}
        {epicsEnabled && task.epic && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] text-violet-700 dark:bg-violet-950 dark:text-violet-300">Epic · {task.epic.title}</span>}
        {milestonesEnabled && task.milestone && (
          <span className="inline-flex items-center gap-1 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            <Diamond size={9} style={{ color: task.milestone.color ?? "#71717a" }} fill={task.milestone.color ?? "#71717a"} />
            {task.milestone.title}
          </span>
        )}
      </div>
    </div>
  );
}

function priorityClassName(priority: string): string {
  if (priority === "URGENT") return "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300";
  if (priority === "HIGH") return "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300";
  if (priority === "NORMAL") return "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300";
  return "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300";
}

function CardShell({ task, users, epicsEnabled, milestonesEnabled, category, className }: { task: Task; users: { id: string; name: string }[]; epicsEnabled: boolean; milestonesEnabled: boolean; category: string; className?: string }) {
  return <article className={cn("rounded-lg border border-zinc-200 bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none", className)}><CardContent task={task} users={users} epicsEnabled={epicsEnabled} milestonesEnabled={milestonesEnabled} category={category} /></article>;
}

function Card({ task, users, epicsEnabled, milestonesEnabled, category, disabled, terminal, dragging, placeholder, onOpen }: {
  task: Task; users: { id: string; name: string }[]; epicsEnabled: boolean; milestonesEnabled: boolean; category: string; disabled: boolean;
  terminal: boolean; dragging: boolean; placeholder: boolean; onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled,
    data: { type: "card", statusId: task.statusId, terminal },
    animateLayoutChanges: () => false,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    // Aucun glissement résiduel après le drop : l'ordre se fige immédiatement.
    transition: dragging ? transition : undefined,
  };
  return (
    <article
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={onOpen}
      aria-label={`Ouvrir la tâche ${task.number}`}
      className={cn(
        "rounded-lg border bg-white p-3 transition-colors hover:border-zinc-300 dark:bg-zinc-900 dark:hover:border-zinc-700",
        placeholder ? "border-dashed border-zinc-400 bg-zinc-200/40 opacity-40 shadow-none dark:border-zinc-600 dark:bg-zinc-800/40" : "border-zinc-200 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:shadow-none",
        disabled ? "cursor-default" : "cursor-grab active:cursor-grabbing",
        isDragging && !placeholder && "z-10 opacity-60",
      )}
    >
      <CardContent task={task} users={users} epicsEnabled={epicsEnabled} milestonesEnabled={milestonesEnabled} category={category} />
    </article>
  );
}
