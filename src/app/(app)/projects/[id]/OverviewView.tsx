"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity as ActivityIcon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Diamond,
  FileText,
  Layers,
  Pencil,
  Plus,
  Settings,
  ShieldCheck,
  Trash2,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import RichTextEditor from "@/components/tasks/RichTextEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/ToastProvider";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { formatActivity } from "@/lib/activity-format";
import { formatDuration, timeProgress } from "@/lib/duration";
import { sameMarkdown } from "@/lib/markdown";
import { isMilestoneOverdue } from "@/lib/project-overview";
import { ROLE_LABELS, STATUS_COLORS, initials } from "@/lib/settings-labels";
import { shortDate } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { MilestoneModal, type MilestoneItem } from "./MilestoneModal";

type EpicOverviewItem = {
  id: string;
  title: string;
  totalTasks: number;
  completedTasks: number;
  percent: number;
};

type OverviewPayload = {
  project: {
    id: string;
    name: string;
    description: string;
    visibility: string;
    isTemplate: boolean;
    spaceName: string;
    epicsEnabled: boolean;
    milestonesEnabled: boolean;
    timeEnabled: boolean;
    fieldsEnabled: boolean;
    depsEnabled: boolean;
  };
  stats: {
    total: number;
    todo: number;
    inProgress: number;
    completed: number;
    canceled: number;
    overdue: number;
    completionPercent: number;
  };
  epics: EpicOverviewItem[];
  milestones: MilestoneItem[];
  recentActivities: {
    id: string;
    field: string;
    oldValue: unknown;
    newValue: unknown;
    createdAt: string;
    actor: { id: string; name: string };
    task: { id: string; number: number; title: string } | null;
  }[];
  activityContext: {
    users: Record<string, string>;
    statuses: Record<string, string>;
    milestones: Record<string, string>;
  };
  team: {
    managers: { id: string; name: string; email: string; hasAvatar: boolean; source: string }[];
    directMemberCount: number;
    groupCount: number;
    groups: { id: string; name: string; role: string; memberCount: number }[];
  };
  timeSummary: {
    totalEstimateMin: number;
    totalLoggedMin: number;
    byUser: { userId: string; name: string; loggedMin: number }[];
  } | null;
};

type SaveState = "saved" | "pending" | "saving";

function epicColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return STATUS_COLORS[hash % STATUS_COLORS.length]!;
}

export default function OverviewView({
  id,
  readOnly,
  canManage,
  onOpenTask,
}: {
  id: string;
  readOnly: boolean;
  canManage: boolean;
  onOpenTask: (taskId: string) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const queryKey = ["project-overview", id];
  const [milestoneModal, setMilestoneModal] = useState<{ open: true; item: MilestoneItem | null } | null>(null);
  const [epicModal, setEpicModal] = useState<{ open: true; item: EpicOverviewItem | null } | null>(null);
  const [confirmDeleteEpicId, setConfirmDeleteEpicId] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [savedDescription, setSavedDescription] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [descFocused, setDescFocused] = useState(false);
  const [remoteDescConflict, setRemoteDescConflict] = useState<string | null>(null);
  const lastRemoteActorRef = useRef<string | null>(null);
  const descTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initializedRef = useRef(false);

  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: async (): Promise<OverviewPayload> => {
      const r = await fetch(`/api/projects/${id}/overview`, { cache: "no-store" });
      if (!r.ok) throw new Error("Impossible de charger l'aperçu du projet");
      return (await r.json()) as OverviewPayload;
    },
  });

  useRealtimeSync({
    url: `/api/projects/${id}/events`,
    onEvent: (ev) => {
      if (ev.type === "project.updated" && ev.actorName) {
        lastRemoteActorRef.current = ev.actorName;
      }
    },
    onSync: () => {
      void qc.invalidateQueries({ queryKey });
    },
  });

  useEffect(() => {
    const incoming = data?.project.description ?? "";
    if (!data) return;
    if (!initializedRef.current) {
      initializedRef.current = true;
      setDescription(incoming);
      setSavedDescription(incoming);
      setSaveState("saved");
      setRemoteDescConflict(null);
      return;
    }
    if (sameMarkdown(incoming, savedDescription)) return;
    const isEditing = descFocused || !sameMarkdown(description, savedDescription) || saveState !== "saved";
    if (isEditing) {
      setRemoteDescConflict(lastRemoteActorRef.current || "un collaborateur");
      return;
    }
    setDescription(incoming);
    setSavedDescription(incoming);
    setSaveState("saved");
    setRemoteDescConflict(null);
    if (descTimer.current) clearTimeout(descTimer.current);
  }, [data, description, savedDescription, saveState, descFocused]);

  useEffect(
    () => () => {
      if (descTimer.current) clearTimeout(descTimer.current);
    },
    [],
  );

  const invalidateEpics = () => {
    void qc.invalidateQueries({ queryKey });
    void qc.invalidateQueries({ queryKey: ["epics", id] });
    void qc.invalidateQueries({ queryKey: ["board-aux", id] });
    void qc.invalidateQueries({ queryKey: ["board", id] });
    void qc.invalidateQueries({ queryKey: ["project-tasks", id] });
    void qc.invalidateQueries({ queryKey: ["task-aux", id] });
  };

  const deleteEpic = useMutation({
    mutationFn: async (epicId: string) => {
      const r = await fetch(`/api/projects/${id}/epics/${epicId}`, {
        method: "DELETE",
        headers: { Origin: window.location.origin },
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || "Suppression impossible");
    },
    onSuccess: () => {
      setConfirmDeleteEpicId(null);
      invalidateEpics();
      toast.success("Epic supprimé.");
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const commitDescription = async (markdown: string) => {
    if (!canManage) return;
    if (descTimer.current) clearTimeout(descTimer.current);
    if (sameMarkdown(markdown, savedDescription)) {
      setSaveState("saved");
      return;
    }
    setSaveState("saving");
    try {
      const r = await fetch(`/api/projects/${id}/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ description: markdown }),
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || "Enregistrement impossible");
      }
      setSavedDescription(markdown);
      setSaveState("saved");
      toast.success("Description enregistrée.");
      void qc.invalidateQueries({ queryKey });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Enregistrement impossible");
      setSaveState("pending");
    }
  };

  if (isError) {
    return (
      <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
        Impossible de charger l&apos;aperçu du projet. Rechargez la page.
      </p>
    );
  }

  if (isLoading || !data) {
    return (
      <div className="mx-auto mt-4 max-w-6xl rounded-xl border border-zinc-200 bg-white p-8 text-center text-xs text-zinc-400 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        Chargement de l&apos;aperçu…
      </div>
    );
  }

  const { project, stats, epics = [], milestones, recentActivities, activityContext, team, timeSummary } = data;
  const activeBase = Math.max(stats.total - stats.canceled, 1);
  const pctCompleted = stats.total > 0 ? (stats.completed / activeBase) * 100 : 0;
  const pctInProgress = stats.total > 0 ? (stats.inProgress / activeBase) * 100 : 0;
  const pctTodo = stats.total > 0 ? (stats.todo / activeBase) * 100 : 0;

  const openMilestones = milestones.filter((m) => m.status !== "REACHED");
  const reachedMilestones = milestones.filter((m) => m.status === "REACHED");
  const orderedMilestones = [...openMilestones, ...reachedMilestones];

  const timeProg = timeSummary ? timeProgress(timeSummary.totalLoggedMin, timeSummary.totalEstimateMin || null) : null;
  const maxUserTime = timeSummary?.byUser[0]?.loggedMin ?? 1;

  return (
    <div className="mx-auto mt-4 max-w-6xl space-y-6">
      <div className="grid items-start gap-6 lg:grid-cols-3">
        {/* Colonne principale (~2/3) */}
        <div className="space-y-6 lg:col-span-2">
          {/* Description du projet */}
          <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-labelledby="overview-desc-heading">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="overview-desc-heading" className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                <FileText size={15} className="text-zinc-500" />
                Description du projet
              </h2>
              {canManage && (
                <button
                  type="button"
                  disabled={saveState !== "pending"}
                  onClick={() => { void commitDescription(description); }}
                  className="rounded-md border border-zinc-200 px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-100 disabled:border-transparent disabled:text-zinc-400 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:disabled:text-zinc-500"
                >
                  {saveState === "saving" ? "Enregistrement…" : saveState === "pending" ? "Enregistrer" : "Enregistré"}
                </button>
              )}
            </div>
            {remoteDescConflict && canManage && (
              <div
                role="status"
                className="mb-3 flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <span>La description a été modifiée par {remoteDescConflict}.</span>
                <button
                  type="button"
                  onClick={() => {
                    const latest = data?.project.description ?? "";
                    if (descTimer.current) clearTimeout(descTimer.current);
                    setDescription(latest);
                    setSavedDescription(latest);
                    setSaveState("saved");
                    setRemoteDescConflict(null);
                  }}
                  className="font-medium underline hover:no-underline"
                >
                  Recharger
                </button>
              </div>
            )}
            {!canManage && !project.description.trim() ? (
              <p className="text-xs italic text-zinc-400 dark:text-zinc-500">
                Aucune description renseignée pour ce projet.
              </p>
            ) : (
              <RichTextEditor
                value={description}
                editable={canManage}
                placeholder="Documentez les objectifs, le périmètre et les liens internes du projet…"
                onFocus={() => setDescFocused(true)}
                onBlur={() => setDescFocused(false)}
                onChange={(markdown) => {
                  if (!canManage) return;
                  setDescription(markdown);
                  if (descTimer.current) clearTimeout(descTimer.current);
                  setSaveState(sameMarkdown(markdown, savedDescription) ? "saved" : "pending");
                  if (!sameMarkdown(markdown, savedDescription)) {
                    descTimer.current = setTimeout(() => { void commitDescription(markdown); }, 2500);
                  }
                }}
                onCommit={commitDescription}
              />
            )}
          </section>

          {/* Avancement global */}
          <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-labelledby="overview-progress-heading">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="overview-progress-heading" className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Avancement global
              </h2>
              <span className="font-mono text-xs font-semibold tabular-nums text-zinc-700 dark:text-zinc-200">
                {stats.completionPercent} % terminé
              </span>
            </div>

            <div
              className="flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
              role="progressbar"
              aria-valuenow={stats.completionPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Avancement global du projet"
            >
              {pctCompleted > 0 && (
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${pctCompleted}%` }}
                  title={`Terminées : ${stats.completed}`}
                />
              )}
              {pctInProgress > 0 && (
                <div
                  className="h-full bg-sky-500 transition-all"
                  style={{ width: `${pctInProgress}%` }}
                  title={`En cours : ${stats.inProgress}`}
                />
              )}
              {pctTodo > 0 && (
                <div
                  className="h-full bg-zinc-300 transition-all dark:bg-zinc-600"
                  style={{ width: `${pctTodo}%` }}
                  title={`À faire : ${stats.todo}`}
                />
              )}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile label="À faire" value={stats.todo} dotClass="bg-zinc-400" />
              <StatTile label="En cours" value={stats.inProgress} dotClass="bg-sky-500" />
              <StatTile label="Terminées" value={stats.completed} dotClass="bg-emerald-500" />
              <StatTile
                label="En retard"
                value={stats.overdue}
                dotClass={stats.overdue > 0 ? "bg-red-500" : "bg-zinc-300 dark:bg-zinc-600"}
                alert={stats.overdue > 0}
              />
            </div>
          </section>

          {/* Epics (si module actif) */}
          {project.epicsEnabled && (
            <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-labelledby="overview-epics-heading">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 id="overview-epics-heading" className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  <Layers size={14} className="text-zinc-500" />
                  Epics
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[11px] font-normal text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                    {epics.length}
                  </span>
                </h2>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setEpicModal({ open: true, item: null })}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <Plus size={13} /> Epic
                  </button>
                )}
              </div>

              {epics.length === 0 ? (
                <p className="rounded-lg border border-dashed border-zinc-200 p-4 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                  Aucun Epic défini sur ce projet.{canManage ? " Créez-en un pour regrouper vos tâches par objectif." : ""}
                </p>
              ) : (
                <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-100 dark:divide-zinc-800 dark:border-zinc-800">
                  {epics.map((epic) => {
                    const color = epicColor(epic.id);
                    const isConfirming = confirmDeleteEpicId === epic.id;
                    return (
                      <li key={epic.id} className="space-y-2 px-3.5 py-3">
                        <div className="flex items-center gap-2.5">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                            {epic.title}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                            {epic.totalTasks === 0
                              ? "0 tâche"
                              : `${epic.completedTasks}/${epic.totalTasks} (${epic.percent} %)`}
                          </span>
                          {canManage && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Modifier l'Epic ${epic.title}`}
                                onClick={() => { setConfirmDeleteEpicId(null); setEpicModal({ open: true, item: epic }); }}
                                className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Supprimer l'Epic ${epic.title}`}
                                onClick={() => setConfirmDeleteEpicId(isConfirming ? null : epic.id)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="pl-5">
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{ width: `${epic.percent}%`, backgroundColor: color }}
                            />
                          </div>
                        </div>
                        {isConfirming && (
                          <div className="ml-5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-zinc-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-zinc-300">
                            <span>
                              Supprimer « {epic.title} » ?
                              {epic.totalTasks > 0 ? ` Les ${epic.totalTasks} tâche(s) seront simplement détachées.` : ""}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteEpicId(null)}
                                className="rounded px-2 py-1 text-zinc-600 hover:bg-white/60 dark:text-zinc-300 dark:hover:bg-zinc-800"
                              >
                                Annuler
                              </button>
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                loading={deleteEpic.isPending}
                                onClick={() => deleteEpic.mutate(epic.id)}
                                className="h-7 px-2.5 text-xs"
                              >
                                Confirmer
                              </Button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {/* Prochains jalons (si module actif) */}
          {project.milestonesEnabled && (
            <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-labelledby="overview-milestones-heading">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 id="overview-milestones-heading" className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  <Diamond size={14} className="text-zinc-500" />
                  Prochains jalons
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[11px] font-normal text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                    {openMilestones.length} ouvert{openMilestones.length > 1 ? "s" : ""}
                  </span>
                </h2>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => setMilestoneModal({ open: true, item: null })}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <Plus size={13} /> Jalon
                  </button>
                )}
              </div>

              {orderedMilestones.length === 0 ? (
                <p className="rounded-lg border border-dashed border-zinc-200 p-4 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                  Aucun jalon défini sur ce projet.{!readOnly ? " Ajoutez une date clé pour suivre vos livrables." : ""}
                </p>
              ) : (
                <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-100 dark:divide-zinc-800 dark:border-zinc-800">
                  {orderedMilestones.map((m) => {
                    const reached = m.status === "REACHED";
                    const overdue = isMilestoneOverdue(m);
                    const total = m.totalTasks ?? 0;
                    const done = m.completedTasks ?? 0;
                    const pct = m.percent ?? 0;
                    const color = reached ? "#10b981" : overdue ? "#ef4444" : (m.color ?? "#71717a");
                    return (
                      <li key={m.id}>
                        <button
                          type="button"
                          onClick={() => setMilestoneModal({ open: true, item: m })}
                          className="flex w-full flex-col gap-2 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <Diamond size={13} style={{ color }} fill={color} className="shrink-0" />
                            <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", reached ? "text-zinc-500 dark:text-zinc-400" : "text-zinc-900 dark:text-zinc-100")}>
                              {m.title}
                            </span>
                            <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                              {shortDate(m.dueDate)}
                            </span>
                            {reached ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                <CheckCircle2 size={10} /> Atteint
                              </span>
                            ) : overdue ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">
                                <AlertTriangle size={10} /> En retard
                              </span>
                            ) : (
                              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                                Ouvert
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 pl-5">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{ width: `${pct}%`, backgroundColor: color }}
                              />
                            </div>
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                              {total === 0 ? "0 tâche" : `${done}/${total} (${pct} %)`}
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {/* Activité récente */}
          <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-labelledby="overview-activity-heading">
            <h2 id="overview-activity-heading" className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              <ActivityIcon size={15} className="text-zinc-500" />
              Activité récente
            </h2>
            {recentActivities.length === 0 ? (
              <p className="text-xs text-zinc-400 dark:text-zinc-500">Aucune activité enregistrée pour ce projet.</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {recentActivities.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5 text-xs">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-zinc-700 dark:text-zinc-200">
                        {formatActivity(
                          { field: a.field, oldValue: a.oldValue, newValue: a.newValue, actor: a.actor },
                          activityContext,
                        )}
                      </p>
                      {a.task && (
                        <button
                          type="button"
                          onClick={() => onOpenTask(a.task!.id)}
                          className="inline-flex max-w-full items-center gap-1 truncate text-[11px] font-medium text-zinc-600 hover:text-zinc-950 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
                        >
                          <span className="font-mono">#{a.task.number}</span>
                          <span className="truncate">{a.task.title}</span>
                        </button>
                      )}
                    </div>
                    <time className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                      {new Date(a.createdAt).toLocaleString("fr-FR", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Colonne secondaire (~1/3) */}
        <aside className="space-y-6">
          {/* Responsables & Équipe */}
          <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-labelledby="overview-team-heading">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="overview-team-heading" className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                <ShieldCheck size={15} className="text-zinc-500" />
                Responsables &amp; Équipe
              </h2>
              {canManage && (
                <Link
                  href={`/projects/${id}/settings`}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                >
                  <Settings size={12} /> Gérer
                </Link>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                Chefs de projet ({team.managers.length})
              </p>
              {team.managers.length === 0 ? (
                <p className="text-xs text-zinc-400">Aucun chef de projet désigné.</p>
              ) : (
                <ul className="space-y-2">
                  {team.managers.map((m) => (
                    <li key={m.id} className="flex items-center gap-2.5 rounded-lg bg-zinc-50 px-2.5 py-2 dark:bg-zinc-800/50">
                      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-[11px] font-semibold text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200">
                        {initials(m.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">{m.name}</p>
                        <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">{m.email}</p>
                      </div>
                      {m.source !== "Direct" && (
                        <span className="shrink-0 rounded bg-zinc-200/70 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300">
                          {m.source}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
              <div className="flex items-center gap-2 rounded-lg border border-zinc-100 px-2.5 py-2 dark:border-zinc-800">
                <Users size={14} className="shrink-0 text-zinc-400" />
                <div>
                  <p className="font-mono text-sm font-semibold tabular-nums text-zinc-800 dark:text-zinc-100">{team.directMemberCount}</p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Membre{team.directMemberCount > 1 ? "s" : ""}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-zinc-100 px-2.5 py-2 dark:border-zinc-800">
                <UsersRound size={14} className="shrink-0 text-zinc-400" />
                <div>
                  <p className="font-mono text-sm font-semibold tabular-nums text-zinc-800 dark:text-zinc-100">{team.groupCount}</p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Groupe{team.groupCount > 1 ? "s" : ""}
                  </p>
                </div>
              </div>
            </div>

            {team.groups.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {team.groups.map((grp) => (
                  <li key={grp.id} className="flex items-center justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                    <span className="truncate font-medium">{grp.name}</span>
                    <span className="shrink-0 text-[11px] text-zinc-400">
                      {ROLE_LABELS[grp.role] ?? grp.role} · {grp.memberCount}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Synthèse du temps (si module actif) */}
          {project.timeEnabled && timeSummary && (
            <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-labelledby="overview-time-heading">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 id="overview-time-heading" className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  <Clock size={15} className="text-zinc-500" />
                  Synthèse du temps
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Temps passé</p>
                  <p className={cn("mt-0.5 font-mono text-base font-semibold tabular-nums", timeProg?.overrun ? "text-red-600 dark:text-red-400" : "text-zinc-900 dark:text-zinc-100")}>
                    {formatDuration(timeSummary.totalLoggedMin)}
                  </p>
                </div>
                <div className="rounded-lg bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Temps estimé</p>
                  <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {timeSummary.totalEstimateMin > 0 ? formatDuration(timeSummary.totalEstimateMin) : "—"}
                  </p>
                </div>
              </div>

              {timeSummary.totalEstimateMin > 0 && timeProg && (
                <div className="mt-3">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                    <div
                      className={cn("h-full rounded-full transition-all", timeProg.overrun ? "bg-red-500" : "bg-zinc-900 dark:bg-zinc-100")}
                      style={{ width: `${timeProg.percent}%` }}
                    />
                  </div>
                  <p className="mt-1 text-right font-mono text-[11px] tabular-nums text-zinc-400">
                    {timeProg.overrun
                      ? `Dépassement de ${formatDuration(Math.abs(timeProg.remaining ?? 0))}`
                      : `${timeProg.percent} % consommé`}
                  </p>
                </div>
              )}

              {timeSummary.byUser.length > 0 ? (
                <div className="mt-4 space-y-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    Par collaborateur
                  </p>
                  <ul className="space-y-2">
                    {timeSummary.byUser.map((u) => (
                      <li key={u.userId} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-zinc-700 dark:text-zinc-200">{u.name}</span>
                          <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
                            {formatDuration(u.loggedMin)}
                          </span>
                        </div>
                        <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                          <div
                            className="h-full rounded-full bg-zinc-700 dark:bg-zinc-300"
                            style={{ width: `${Math.max(6, Math.round((u.loggedMin / maxUserTime) * 100))}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="mt-3 text-xs text-zinc-400 dark:text-zinc-500">Aucune saisie de temps enregistrée.</p>
              )}
            </section>
          )}
        </aside>
      </div>

      {milestoneModal && (
        <MilestoneModal
          projectId={id}
          milestone={milestoneModal.item}
          readOnly={readOnly}
          canManage={canManage}
          onClose={() => setMilestoneModal(null)}
        />
      )}

      {epicModal && (
        <EpicEditorModal
          projectId={id}
          epic={epicModal.item}
          onSaved={invalidateEpics}
          onClose={() => setEpicModal(null)}
        />
      )}
    </div>
  );
}

function EpicEditorModal({
  projectId,
  epic,
  onSaved,
  onClose,
}: {
  projectId: string;
  epic: EpicOverviewItem | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState(epic?.title ?? "");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = useMutation({
    mutationFn: async () => {
      const url = epic ? `/api/projects/${projectId}/epics/${epic.id}` : `/api/projects/${projectId}/epics`;
      const r = await fetch(url, {
        method: epic ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ title: title.trim() }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || "Enregistrement impossible");
    },
    onSuccess: () => {
      onSaved();
      toast.success(epic ? "Epic mis à jour." : "Epic créé.");
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={epic ? "Modifier l'Epic" : "Nouvel Epic"}
    >
      <button type="button" aria-label="Fermer" onClick={onClose} className="fixed inset-0 cursor-default" />
      <form
        className="relative z-10 w-full max-w-md space-y-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim() || save.isPending) return;
          save.mutate();
        }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers size={15} className="text-zinc-500" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {epic ? "Modifier l’Epic" : "Nouvel Epic"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X size={16} />
          </button>
        </div>

        <label className="block space-y-1 text-xs">
          <span className="font-medium text-zinc-700 dark:text-zinc-300">Titre de l’Epic</span>
          <Input
            autoFocus
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ex. Refonte authentification, Déploiement v2…"
            className="w-full"
          />
        </label>

        <div className="flex justify-end gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" size="sm" loading={save.isPending} disabled={!title.trim()}>
            {save.isPending ? "Enregistrement…" : epic ? "Enregistrer" : "Créer l’Epic"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function StatTile({
  label,
  value,
  dotClass,
  alert = false,
}: {
  label: string;
  value: number;
  dotClass: string;
  alert?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2.5",
        alert
          ? "border-red-200 bg-red-50/70 dark:border-red-900/60 dark:bg-red-950/30"
          : "border-zinc-100 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-800/40",
      )}
    >
      <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
        <span className={cn("h-2 w-2 rounded-full", dotClass)} />
        <span>{label}</span>
      </div>
      <p className={cn("mt-1 font-mono text-xl font-semibold tabular-nums", alert ? "text-red-700 dark:text-red-300" : "text-zinc-900 dark:text-zinc-100")}>
        {value}
      </p>
    </div>
  );
}
