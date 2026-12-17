"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Copy, Download, GanttChartSquare, KanbanSquare, LayoutDashboard, List, Loader2, Settings, WifiOff, X } from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import OverviewView from "./OverviewView";
import Board from "./Board";
import ListView from "./ListView";
import GanttView from "./GanttView";
import TaskPanel from "./TaskPanel";
import { priorityLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";

type View = "apercu" | "kanban" | "liste" | "gantt";

type TaskTemplate = {
  id: string;
  number: number;
  title: string;
  priority: string;
  statusId: string;
  status?: { id: string; name: string; color: string };
  tags?: { id: string; name: string; color: string }[];
  _count: { checklist: number; subtasks: number };
};

type StatusOption = { id: string; name: string; color: string; category: string };

export default function ProjectWorkspace({
  id, name, readOnly, canManage, initialView, initialTaskId,
}: {
  id: string; name: string; readOnly: boolean; canManage: boolean;
  initialView: View; initialTaskId: string | null;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const [view, setView] = useState<View>(initialView);
  const [taskId, setTaskId] = useState<string | null>(initialTaskId);
  const [archiveTick, setArchiveTick] = useState(0);
  const [tplOpen, setTplOpen] = useState(false);
  const [targetStatusId, setTargetStatusId] = useState<string>("");

  const { status: realtimeStatus } = useRealtimeSync({
    url: `/api/projects/${id}/events`,
    onEvent: (ev) => {
      if (ev.type === "project.deleted") {
        toast.info("Ce projet a été supprimé.");
        router.push("/");
      }
    },
    onSync: () => {
      void qc.invalidateQueries({ queryKey: ["task-templates", id] });
      void qc.invalidateQueries({ queryKey: ["board", id] });
    },
  });

  useEffect(() => {
    try {
      const hasExplicitQuery = new URLSearchParams(window.location.search).has("vue");
      if (!hasExplicitQuery) {
        const pref = localStorage.getItem("default_project_view");
        if (pref === "apercu" || pref === "kanban" || pref === "liste" || pref === "gantt") setView(pref);
      }
    } catch {}
  }, []);

  const { data: boardMeta } = useQuery({
    queryKey: ["board", id],
    queryFn: async () => {
      const r = await fetch(`/api/projects/${id}`, { cache: "no-store" });
      if (!r.ok) throw new Error("Impossible de charger le projet");
      const json = (await r.json()) as { statuses?: StatusOption[]; tasks?: unknown[]; project?: Record<string, unknown> };
      return {
        statuses: Array.isArray(json.statuses) ? json.statuses : [],
        tasks: Array.isArray(json.tasks) ? json.tasks : [],
        project: json.project,
      };
    },
  });

  const { data: taskTemplates } = useQuery({
    queryKey: ["task-templates", id],
    queryFn: async () => {
      const r = await fetch(`/api/projects/${id}/task-templates`, { cache: "no-store" });
      if (!r.ok) return { templates: [] as TaskTemplate[] };
      const json = (await r.json().catch(() => null)) as { templates?: TaskTemplate[] } | null;
      return { templates: Array.isArray(json?.templates) ? json.templates : [] };
    },
  });

  const createFromTemplate = useMutation({
    mutationFn: async ({ templateId, statusId }: { templateId: string; statusId?: string }) => {
      const r = await fetch(`/api/tasks/${templateId}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify(statusId ? { statusId } : {}),
      });
      if (!r.ok) throw new Error("Instanciation impossible");
      return (await r.json()) as { id: string };
    },
    onSuccess: (res) => {
      setTplOpen(false);
      setTargetStatusId("");
      void qc.invalidateQueries({ queryKey: ["board", id] });
      void qc.invalidateQueries({ queryKey: ["project-tasks", id] });
      void qc.invalidateQueries({ queryKey: ["project-overview", id] });
      toast.success("Tâche créée depuis le modèle.");
      setTaskId(res.id);
    },
    onError: (err) => {
      toast.error((err as Error).message || "Instanciation impossible.");
    },
  });

  useEffect(() => {
    const onView = (e: Event) => setView((e as CustomEvent<View>).detail);
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ projectId?: string; taskId: string }>).detail;
      if (!detail.projectId || detail.projectId === id) setTaskId(detail.taskId);
    };
    window.addEventListener("app:set-view", onView);
    window.addEventListener("app:open-task", onOpen);
    return () => {
      window.removeEventListener("app:set-view", onView);
      window.removeEventListener("app:open-task", onOpen);
    };
  }, [id]);

  const changeView = (next: View) => {
    setView(next);
    const url = new URL(window.location.href);
    url.searchParams.set("vue", next);
    url.searchParams.delete("tache");
    window.history.replaceState(null, "", url);
    setTaskId(null);
  };

  const tabs: { key: View; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
    { key: "apercu", label: "Aperçu", icon: LayoutDashboard },
    { key: "kanban", label: "Kanban", icon: KanbanSquare },
    { key: "liste", label: "Liste", icon: List },
    { key: "gantt", label: "Gantt", icon: GanttChartSquare },
  ];

  const templates = taskTemplates?.templates ?? [];
  const statuses = boardMeta?.statuses ?? [];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">{name}</h1>
          <nav className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900" aria-label="Vues du projet">
            {tabs.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => changeView(key)}
                aria-current={view === key ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  view === key
                    ? "bg-white text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-white/10 dark:text-white dark:shadow-none"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200",
                )}
              >
                <Icon size={14} /> {label}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {realtimeStatus === "reconnecting" && (
            <span
              role="status"
              aria-live="polite"
              title="Connexion temps réel interrompue, reconnexion automatique en cours"
              className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
            >
              <WifiOff size={12} /> Reconnexion…
            </span>
          )}
          <span className="rounded bg-zinc-100 px-2 py-1 text-[11px] font-medium text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
            {readOnly ? "Lecture seule" : "Édition"}
          </span>
          {!readOnly && templates.length > 0 && (
            <button
              type="button"
              onClick={() => { setTargetStatusId(""); setTplOpen(true); }}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:shadow-none dark:hover:bg-zinc-800"
            >
              <Copy size={13} /> Depuis un modèle ({templates.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => { setView("kanban"); setArchiveTick((t) => t + 1); }}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:hover:bg-zinc-800"
          >
            <Archive size={13} /> Archives
          </button>
          {canManage ? (
            <Link
              href={`/projects/${id}/settings`}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:hover:bg-zinc-800"
            >
              <Settings size={13} /> Réglages
            </Link>
          ) : (
            <Link
              href={`/projects/${id}/settings?section=exports`}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:hover:bg-zinc-800"
            >
              <Download size={13} /> Exports
            </Link>
          )}
        </div>
      </div>

      {view === "apercu" && <OverviewView id={id} readOnly={readOnly} canManage={canManage} onOpenTask={setTaskId} />}
      {view === "kanban" && <Board id={id} readOnly={readOnly} canManage={canManage} archiveTick={archiveTick} onOpenTask={setTaskId} />}
      {view === "liste" && <ListView id={id} readOnly={readOnly} onOpenTask={setTaskId} />}
      {view === "gantt" && <GanttView id={id} readOnly={readOnly} canManage={canManage} onOpenTask={setTaskId} />}

      {tplOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label="Créer depuis un modèle de tâche">
          <button type="button" aria-label="Fermer" onClick={() => setTplOpen(false)} className="absolute inset-0" />
          <div className="relative w-full max-w-lg space-y-3 rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Créer une tâche depuis un modèle</h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  La nouvelle tâche est créée en tête de la colonne cible avec sa checklist réinitialisée.
                </p>
              </div>
              <button type="button" onClick={() => setTplOpen(false)} aria-label="Fermer" className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200">
                <X size={16} />
              </button>
            </div>

            {statuses.length > 0 && (
              <label className="flex items-center justify-between gap-3 rounded-lg bg-zinc-50 px-3 py-2 text-xs dark:bg-zinc-800/50">
                <span className="font-medium text-zinc-600 dark:text-zinc-300">Colonne cible</span>
                <select
                  aria-label="Colonne cible"
                  value={targetStatusId}
                  onChange={(e) => setTargetStatusId(e.target.value)}
                  className="h-8 text-xs"
                >
                  <option value="">Statut par défaut du modèle</option>
                  {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            )}

            <ul className="max-h-80 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {templates.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">
                      {t.title}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                      {t.status && (
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.status.color }} />
                          {t.status.name}
                        </span>
                      )}
                      {t.priority !== "NONE" && <span>· {priorityLabel(t.priority)}</span>}
                      <span>· {t._count.checklist} checklist · {t._count.subtasks} sous-tâche(s)</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={createFromTemplate.isPending}
                    onClick={() => createFromTemplate.mutate({ templateId: t.id, statusId: targetStatusId || undefined })}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                  >
                    {createFromTemplate.isPending && <Loader2 size={12} className="animate-spin" />}
                    Utiliser
                  </button>
                </li>
              ))}
            </ul>

            {canManage && (
              <div className="flex items-center justify-end border-t border-zinc-100 pt-3 dark:border-zinc-800">
                <Link
                  href={`/projects/${id}/settings?section=modeles`}
                  onClick={() => setTplOpen(false)}
                  className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-900 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  <Settings size={13} />
                  Gérer les modèles
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      {taskId && (
        <TaskPanel
          projectId={id}
          taskId={taskId}
          readOnly={readOnly}
          canManage={canManage}
          onClose={() => setTaskId(null)}
          onNavigate={setTaskId}
        />
      )}
    </div>
  );
}
