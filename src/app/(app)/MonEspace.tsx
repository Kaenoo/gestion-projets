"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, CalendarDays, CheckCircle2, Copy, FolderKanban, Globe, Loader2, Lock, Plus, X,
} from "lucide-react";
import TaskPanel from "@/app/(app)/projects/[id]/TaskPanel";
import { useToast } from "@/components/ui/ToastProvider";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import type { ShellProject } from "@/lib/shell-data";
import { isOverdue, PRIORITY_COLORS, priorityLabel, shortDate } from "@/lib/labels";
import { groupMonEspaceTasks, type MonEspaceGroupBy } from "@/lib/mon-espace";
import { cn } from "@/lib/utils";

type Task = {
  id: string; number: number; title: string; projectId: string; statusId: string;
  priority: string; dueDate: string | null; startDate: string | null; completedAt: string | null; ownerId: string;
  project: { name: string }; status: { name: string; color: string; category: string };
  assignees: { userId: string }[]; tags: { id: string; name: string; color: string }[];
  isOwner?: boolean; isAssigned?: boolean;
};

type Tab = "assigned" | "owner" | "all";
type GroupBy = MonEspaceGroupBy;

export function MonEspace({
  projects: initialProjects,
  spaces: initialSpaces,
  templates: initialTemplates,
  canCreateProject,
}: {
  projects: ShellProject[];
  spaces: { id: string; name: string }[];
  templates: { id: string; name: string; spaceName: string }[];
  canCreateProject: boolean;
}) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("all");
  const [groupBy, setGroupBy] = useState<GroupBy>("echeance");
  // Masquer les terminées activé par défaut pour une lecture immédiate.
  const [hideDone, setHideDone] = useState(true);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const { data: shellLive } = useQuery({
    queryKey: ["me-shell"],
    initialData: { projects: initialProjects, allSpaces: initialSpaces },
    staleTime: 60_000,
    queryFn: async () => {
      const r = await fetch("/api/me/shell", { cache: "no-store" });
      if (!r.ok) return { projects: initialProjects, allSpaces: initialSpaces };
      const json = (await r.json()) as { projects?: ShellProject[]; allSpaces?: { id: string; name: string }[] };
      return {
        projects: Array.isArray(json.projects) ? json.projects : initialProjects,
        allSpaces: Array.isArray(json.allSpaces) ? json.allSpaces : initialSpaces,
      };
    },
  });

  const projects = shellLive?.projects ?? initialProjects;
  const spaces = shellLive?.allSpaces ?? initialSpaces;
  const templates = useMemo(() => {
    if (!shellLive) return initialTemplates;
    return projects
      .filter((p) => p.isTemplate)
      .map((p) => ({ id: p.id, name: p.name, spaceName: p.spaceName }));
  }, [shellLive, projects, initialTemplates]);

  // Synchronisation temps réel SSE : actualise Mon Espace (tâches + projets accessibles) sans recharger.
  useRealtimeSync({
    url: "/api/me/events",
    onSync: (events, reason) => {
      if (reason !== "event" || events.some((e) => e.type === "my_tasks.updated" || e.type === "sidebar.updated")) {
        void qc.invalidateQueries({ queryKey: ["me-tasks"] });
      }
      if (reason !== "event" || events.some((e) => e.type === "sidebar.updated")) {
        void qc.invalidateQueries({ queryKey: ["me-shell"] });
      }
    },
  });

  const { data, isLoading } = useQuery({
    queryKey: ["me-tasks"],
    queryFn: async () =>
      (await (await fetch("/api/me/tasks", { cache: "no-store" })).json()) as {
        tasks: Task[];
        canWrite: Record<string, boolean>;
        ownerId?: string;
      },
  });

  const baseTasks = useMemo(
    () => (data?.tasks ?? []).filter((t) => !hideDone || !t.completedAt),
    [data?.tasks, hideDone],
  );

  const assignedList = useMemo(
    () => baseTasks.filter((t) => t.isAssigned),
    [baseTasks],
  );
  const ownerList = useMemo(
    () => baseTasks.filter((t) => t.isOwner),
    [baseTasks],
  );

  const tabTasks = tab === "assigned" ? assignedList : tab === "owner" ? ownerList : baseTasks;

  const soon = useMemo(() => {
    const cutoff = Date.now() + 7 * 86_400_000;
    return (data?.tasks ?? [])
      .filter((t) => t.dueDate && !t.completedAt && new Date(t.dueDate).getTime() <= cutoff)
      .sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime());
  }, [data?.tasks]);

  const groups = useMemo(
    () => groupMonEspaceTasks(tabTasks, groupBy),
    [tabTasks, groupBy],
  );

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "assigned", label: "Assignées", count: assignedList.length },
    { id: "owner", label: "Responsable", count: ownerList.length },
    { id: "all", label: "Toutes", count: baseTasks.length },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Mon Espace</h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Vue consolidée de vos tâches et échéances sur vos projets accessibles.
          </p>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-3">
        {/* Colonne principale (~2/3) : tâches unifiées et dédupliquées */}
        <section className="space-y-3 lg:col-span-2" aria-label="Mes tâches">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
              role="tablist"
              aria-label="Filtrer par rôle sur la tâche"
            >
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => setTab(item.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    tab === item.id
                      ? "bg-white text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-white/10 dark:text-white dark:shadow-none"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200",
                  )}
                >
                  {item.label}
                  <span className="rounded bg-zinc-100 px-1.5 py-0.2 font-mono text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                    {item.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <select
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as GroupBy)}
                aria-label="Regrouper mes tâches"
                className="h-8 text-xs"
              >
                <option value="echeance">Par échéance</option>
                <option value="priorite">Par priorité</option>
                <option value="projet">Par projet</option>
              </select>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={hideDone}
                  onChange={(e) => setHideDone(e.target.checked)}
                />
                Masquer les terminées
              </label>
            </div>
          </div>

          {isLoading && (
            <div className="rounded-lg border border-zinc-200 bg-white p-6 text-center text-xs text-zinc-400 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
              Chargement…
            </div>
          )}

          {!isLoading && groups.length === 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-xs text-zinc-500 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:shadow-none">
              <CheckCircle2 size={15} className="shrink-0 text-emerald-500" />
              <span>Aucune tâche active dans cette vue.</span>
            </div>
          )}

          {!isLoading && groups.length > 0 && (
            <div className="space-y-4">
              {groups.map((group) => (
                <div
                  key={group.key}
                  className="overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none"
                >
                  <div className="flex items-center justify-between border-b border-zinc-100 bg-zinc-50/80 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                      {group.label}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-400">{group.tasks.length}</span>
                  </div>
                  <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {group.tasks.map((t) => (
                      <li
                        key={t.id}
                        className="flex items-center gap-3 px-3 py-2 text-sm transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/50"
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: t.status.color }}
                        />
                        <span className="w-10 shrink-0 font-mono text-xs tabular-nums text-zinc-400 dark:text-zinc-500">
                          #{t.number}
                        </span>
                        <button
                          type="button"
                          onClick={() => setTaskId(t.id)}
                          className="min-w-0 flex-1 truncate text-left font-medium text-zinc-800 hover:text-zinc-950 hover:underline dark:text-zinc-100 dark:hover:text-white"
                        >
                          {t.title}
                        </button>
                        <div className="flex shrink-0 items-center gap-2">
                          {t.priority !== "NONE" && (
                            <span className={cn("hidden rounded px-1.5 py-0.5 text-[10px] font-medium sm:inline", PRIORITY_COLORS[t.priority])}>
                              {priorityLabel(t.priority)}
                            </span>
                          )}
                          <Link
                            href={`/projects/${t.projectId}`}
                            className="hidden max-w-28 truncate rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-600 hover:text-zinc-950 md:inline dark:bg-zinc-800 dark:text-zinc-300 dark:hover:text-white"
                          >
                            {t.project.name}
                          </Link>
                          <span
                            className="inline-flex whitespace-nowrap items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{ backgroundColor: `${t.status.color}20`, color: t.status.color }}
                          >
                            {t.status.name}
                          </span>
                          <span className="min-w-[4.75rem] shrink-0 whitespace-nowrap text-right tabular-nums">
                            {t.dueDate ? (
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums",
                                  isOverdue(t.dueDate) && !t.completedAt
                                    ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300"
                                    : "text-zinc-500 dark:text-zinc-400",
                                )}
                              >
                                <CalendarDays size={10} className="shrink-0" />
                                {shortDate(t.dueDate)}
                              </span>
                            ) : (
                              <span className="text-[11px] text-zinc-300 dark:text-zinc-700">—</span>
                            )}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Colonne secondaire (~1/3) : Échéances compactes + Mes projets */}
        <aside className="space-y-5">
          <section aria-labelledby="echeances-heading" className="space-y-2">
            <h2 id="echeances-heading" className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              <AlertTriangle size={14} className="text-amber-500" />
              Échéances &amp; retards (7 j)
            </h2>
            {soon.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none">
                <CheckCircle2 size={15} className="shrink-0 text-emerald-500" />
                <span>Aucune échéance dans les 7 prochains jours.</span>
              </div>
            ) : (
              <ul className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
                {soon.map((t) => {
                  const late = isOverdue(t.dueDate);
                  return (
                    <li key={t.id} className="flex items-center gap-2 px-3 py-2 text-xs hover:bg-zinc-50/80 dark:hover:bg-zinc-800/50">
                      <span className={cn("h-2 w-2 shrink-0 rounded-full", late ? "bg-red-500" : "bg-amber-400")} />
                      <button
                        type="button"
                        onClick={() => setTaskId(t.id)}
                        className="min-w-0 flex-1 truncate text-left font-medium text-zinc-800 hover:text-zinc-950 hover:underline dark:text-zinc-100 dark:hover:text-white"
                      >
                        <span className="mr-1 font-mono text-zinc-400">#{t.number}</span>
                        {t.title}
                      </button>
                      <span
                        className={cn(
                          "shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums",
                          late
                            ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300"
                            : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
                        )}
                      >
                        {shortDate(t.dueDate)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="projets-heading" className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 id="projets-heading" className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                <FolderKanban size={14} />
                Mes projets ({projects.length})
              </h2>
              {canCreateProject && (
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                >
                  <Plus size={13} /> Nouveau projet
                </button>
              )}
            </div>

            {projects.length === 0 ? (
              <p className="rounded-lg border border-zinc-200 bg-white px-3 py-3 text-xs text-zinc-500 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
                Aucun projet accessible pour le moment.
              </p>
            ) : (
              <div className="grid gap-2">
                {projects.map((p) => (
                  <Link
                    key={p.id}
                    href={`/projects/${p.id}`}
                    className="group flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors hover:border-zinc-300 hover:bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-800/60"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-zinc-900 group-hover:text-zinc-950 dark:text-zinc-100 dark:group-hover:text-white">
                          {p.name}
                        </span>
                        {p.isTemplate && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                            <Copy size={9} /> Modèle
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                        <span className="truncate">{p.spaceName}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          {p.visibility === "PUBLIC_INTERNAL" ? <Globe size={10} /> : <Lock size={10} />}
                          {p.visibility === "PUBLIC_INTERNAL" ? "Public interne" : "Privé"}
                        </span>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[11px] tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300" title="Tâches actives">
                      {p.activeTasks}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      {createOpen && (
        <CreateProjectModal
          spaces={spaces}
          templates={templates}
          onClose={() => setCreateOpen(false)}
        />
      )}

      {taskId && (() => {
        const task = data?.tasks.find((t) => t.id === taskId);
        if (!task) return null;
        return (
          <TaskPanel
            projectId={task.projectId}
            taskId={taskId}
            readOnly={!data?.canWrite[task.projectId]}
            onClose={() => setTaskId(null)}
            onNavigate={setTaskId}
          />
        );
      })()}
    </div>
  );
}

function CreateProjectModal({
  spaces,
  templates,
  onClose,
}: {
  spaces: { id: string; name: string }[];
  templates: { id: string; name: string; spaceName: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState("");
  const [spaceId, setSpaceId] = useState(spaces[0]?.id ?? "");
  const [visibility, setVisibility] = useState<"PRIVATE" | "PUBLIC_INTERNAL">("PRIVATE");
  const [templateId, setTemplateId] = useState("");
  const [includeTasks, setIncludeTasks] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const r = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({
          name: name.trim(),
          spaceId: spaceId || undefined,
          visibility,
          templateId: templateId || null,
          includeTasks,
        }),
      });
      const json = (await r.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!r.ok || !json.id) throw new Error(json.error || "Création impossible");
      void qc.invalidateQueries();
      toast.success("Projet créé.");
      onClose();
      router.push(`/projects/${json.id}`);
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label="Nouveau projet">
      <button type="button" aria-label="Fermer" onClick={onClose} className="absolute inset-0" />
      <form
        onSubmit={submit}
        className="relative w-full max-w-md space-y-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Nouveau projet</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200">
            <X size={16} />
          </button>
        </div>

        <label className="block space-y-1 text-xs">
          <span className="font-medium text-zinc-700 dark:text-zinc-300">Nom du projet</span>
          <input
            autoFocus
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex. Refonte portail interne"
            className="w-full"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">Espace</span>
            <select value={spaceId} onChange={(e) => setSpaceId(e.target.value)} className="w-full">
              {spaces.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">Visibilité</span>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as "PRIVATE" | "PUBLIC_INTERNAL")}
              className="w-full"
            >
              <option value="PRIVATE">Privé</option>
              <option value="PUBLIC_INTERNAL">Public interne</option>
            </select>
          </label>
        </div>

        <div className="space-y-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">Créer depuis un modèle (facultatif)</span>
            <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="w-full">
              <option value="">Projet vierge (workflow par défaut)</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({t.spaceName})</option>
              ))}
            </select>
          </label>
          {templateId && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={includeTasks}
                onChange={(e) => setIncludeTasks(e.target.checked)}
              />
              Copier les tâches modèles du projet (sans commentaires ni historique)
            </label>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
          >
            {busy && <Loader2 size={13} className="animate-spin" />}
            {busy ? "Création…" : "Créer le projet"}
          </button>
        </div>
      </form>
    </div>
  );
}
