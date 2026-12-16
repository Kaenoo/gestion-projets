"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangle, ArrowDown, ArrowUp, Bookmark, CheckSquare, Clock, Download, FileJson, FileSpreadsheet,
  GripVertical, ListTree, Pencil, Plus, Search, Trash2, UsersRound,
} from "lucide-react";
import { FIELD_TYPES, FIELD_TYPE_LABELS } from "@/lib/custom-fields";
import type { FieldType } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/ToastProvider";
import {
  AUTO_ARCHIVE_OPTIONS,
  type AutoArchiveDays,
} from "@/lib/archive";
import { formatDuration } from "@/lib/duration";
import { PRIORITY_COLORS, priorityLabel } from "@/lib/labels";
import { TaskTemplateModal, type TaskTemplateItem } from "./TaskTemplateModal";
// Les valeurs d'auto-archivage sont validées côté serveur ; le client reste souple.

import {
  CATEGORY_LABELS,
  MODULES,
  ROLE_LABELS,
  STATUS_COLORS,
  VISIBILITY_LABELS,
  initials,
} from "@/lib/settings-labels";
import { cn } from "@/lib/utils";

type Status = { id: string; name: string; color: string; category: string; position: number; taskCount: number };
type Member = { userId: string; role: string; user: { id: string; name: string; email: string } };
type GroupSummary = { id: string; name: string; description: string | null; memberCount: number };
type GroupMemberRow = { groupId: string; role: string; group: GroupSummary };
type Candidate = { id: string; name: string; email: string };
type CustomFieldDef = { id: string; name: string; type: FieldType; options: string[]; position: number };
type TagDef = { id: string; name: string; color: string; taskCount: number };
type Project = {
  id: string; name: string; visibility: string; isTemplate: boolean; autoArchiveDays: number | null;
  epicsEnabled: boolean; milestonesEnabled: boolean; timeEnabled: boolean; fieldsEnabled: boolean; depsEnabled: boolean;
};

type Section = "general" | "modules" | "workflow" | "etiquettes" | "modeles" | "champs" | "membres" | "exports" | "danger";

const BASE_SECTIONS: { id: Section; label: string; hint: string; managerOnly: boolean }[] = [
  { id: "general", label: "Général", hint: "Identité, modèle et archivage", managerOnly: true },
  { id: "modules", label: "Modules", hint: "Fonctionnalités activables", managerOnly: true },
  { id: "workflow", label: "Workflow", hint: "Statuts et ordre", managerOnly: true },
  { id: "etiquettes", label: "Étiquettes", hint: "Catégories colorées", managerOnly: true },
  { id: "modeles", label: "Modèles", hint: "Modèles de tâches autonomes", managerOnly: true },
  { id: "champs", label: "Champs personnalisés", hint: "Attributs typés des tâches", managerOnly: true },
  { id: "membres", label: "Membres", hint: "Accès au projet", managerOnly: true },
  { id: "exports", label: "Exports", hint: "Exporter les données du projet", managerOnly: false },
  { id: "danger", label: "Zone de danger", hint: "Suppression définitive", managerOnly: true },
];

async function api(url: string, method: string, body?: unknown) {
  const r = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", Origin: window.location.origin },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json.error || "Erreur");
  return json;
}

export function ProjectSettings({
  canManage = true,
  initialSection = "general",
  initial,
  statuses,
  members,
  candidates,
  collaborators = [],
  initialFields,
  initialTags,
  initialTemplates = [],
  initialGroupMembers = [],
  allGroups = [],
}: {
  canManage?: boolean;
  initialSection?: string;
  initial: Project;
  statuses: Status[];
  members: Member[];
  candidates: Candidate[];
  collaborators?: { id: string; name: string }[];
  initialFields: CustomFieldDef[];
  initialTags: TagDef[];
  initialTemplates?: TaskTemplateItem[];
  initialGroupMembers?: GroupMemberRow[];
  allGroups?: GroupSummary[];
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const [section, setSection] = useState<Section>(
    canManage ? ((initialSection as Section) || "general") : "exports",
  );
  const [project, setProject] = useState(initial);
  const [savingModule, setSavingModule] = useState<string | null>(null);
  const [savingGeneral, setSavingGeneral] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [list, setList] = useState(statuses);
  const [fields, setFields] = useState<CustomFieldDef[]>(initialFields);
  const [tags, setTags] = useState<TagDef[]>(initialTags);
  const [templates, setTemplates] = useState<TaskTemplateItem[]>(initialTemplates);
  const [templateModal, setTemplateModal] = useState<{ open: true; item: TaskTemplateItem | null } | null>(null);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<string | null>(null);
  // Options Exports
  const [expIncludeArchived, setExpIncludeArchived] = useState(false);
  const [expStatusId, setExpStatusId] = useState("");
  const [expAdvanced, setExpAdvanced] = useState(true);
  const [timeFrom, setTimeFrom] = useState("");
  const [timeTo, setTimeTo] = useState("");
  const [timeUserId, setTimeUserId] = useState("");
  const [newTagColor, setNewTagColor] = useState(STATUS_COLORS[1] ?? "#3b82f6");
  const [confirmDeleteTagId, setConfirmDeleteTagId] = useState<string | null>(null);
  const [newFieldType, setNewFieldType] = useState<FieldType>("TEXT");
  const [newFieldOptions, setNewFieldOptions] = useState("");
  const [memberList, setMemberList] = useState(members);
  const [groupList, setGroupList] = useState<GroupMemberRow[]>(initialGroupMembers);
  const [groupSearch, setGroupSearch] = useState("");
  const [newGroupRole, setNewGroupRole] = useState("MEMBER");
  const [confirmDelete, setConfirmDelete] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Status | null>(null);
  const [massTarget, setMassTarget] = useState<Status | null>(null);
  const [massConfirm, setMassConfirm] = useState(false);
  const [reassignTo, setReassignTo] = useState("");
  const [search, setSearch] = useState("");

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!massConfirm && !deleteTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setMassConfirm(false); setDeleteTarget(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [massConfirm, deleteTarget]);

  const run = async (fn: () => Promise<unknown>, success = "Enregistré.") => {
    setBusyAction(true);
    try {
      await fn();
      toast.success(success);
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  async function patchProject(patch: Partial<Project>, success: string, moduleKey?: string) {
    const previous = project;
    setProject((prev) => ({ ...prev, ...patch }));
    if (moduleKey) setSavingModule(moduleKey);
    else setSavingGeneral(true);
    try {
      await api(`/api/projects/${project.id}/settings`, "PATCH", patch);
      toast.success(success);
      void qc.invalidateQueries({ queryKey: ["board", project.id] });
      void qc.invalidateQueries({ queryKey: ["project-tasks", project.id] });
      void qc.invalidateQueries({ queryKey: ["task-aux", project.id] });
      void qc.invalidateQueries({ queryKey: ["milestones", project.id] });
      void qc.invalidateQueries({ queryKey: ["project-overview", project.id] });
      router.refresh();
    } catch (e) {
      setProject(previous);
      toast.error((e as Error).message || "Impossible d'enregistrer le réglage.");
    } finally {
      if (moduleKey) setSavingModule((cur) => (cur === moduleKey ? null : cur));
      else setSavingGeneral(false);
    }
  }

  async function patchStatus(id: string, patch: Partial<Status>, success = "Statut mis à jour.") {
    setList((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    await run(() => api(`/api/projects/${project.id}/statuses/${id}`, "PATCH", patch), success);
  }

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = list.findIndex((s) => s.id === active.id);
    const newIndex = list.findIndex((s) => s.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(list, oldIndex, newIndex).map((s, i) => ({ ...s, position: i }));
    setList(next);
    void run(
      () => api(`/api/projects/${project.id}/statuses/${active.id}`, "PATCH", {
        beforeId: null,
        afterId: newIndex < next.length - 1 ? next[newIndex + 1]?.id ?? null : null,
      }),
      "Ordre des statuts enregistré.",
    );
  }

  const available = useMemo(() => {
    const ids = new Set(memberList.map((m) => m.userId));
    const q = search.trim().toLowerCase();
    return candidates.filter((c) => !ids.has(c.id) && (!q || c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q))).slice(0, 8);
  }, [candidates, memberList, search]);

  async function addMember(candidate: Candidate, role: string) {
    await run(() => api(`/api/projects/${project.id}/members`, "POST", { email: candidate.email, role }), "Membre ajouté.");
    setMemberList((prev) => [...prev, { userId: candidate.id, role, user: candidate }]);
    setSearch("");
  }

  async function updateMember(userId: string, role: string) {
    const previous = memberList;
    setMemberList((prev) => prev.map((m) => (m.userId === userId ? { ...m, role } : m)));
    try {
      await api(`/api/projects/${project.id}/members`, "POST", {
        email: previous.find((m) => m.userId === userId)?.user.email,
        role,
      });
      toast.success("Rôle mis à jour.");
    } catch (e) {
      setMemberList(previous);
      toast.error((e as Error).message);
    }
  }

  async function removeMember(userId: string) {
    await run(() => api(`/api/projects/${project.id}/members?userId=${encodeURIComponent(userId)}`, "DELETE"), "Membre retiré.");
    setMemberList((prev) => prev.filter((m) => m.userId !== userId));
  }

  const availableGroups = useMemo(() => {
    const ids = new Set(groupList.map((g) => g.groupId));
    const q = groupSearch.trim().toLowerCase();
    return allGroups.filter((g) => !ids.has(g.id) && (!q || g.name.toLowerCase().includes(q))).slice(0, 8);
  }, [allGroups, groupList, groupSearch]);

  async function addGroup(group: GroupSummary, role: string) {
    await run(() => api(`/api/projects/${project.id}/groups`, "POST", { groupId: group.id, role }), "Groupe rattaché au projet.");
    setGroupList((prev) => [...prev, { groupId: group.id, role, group }].sort((a, b) => a.group.name.localeCompare(b.group.name, "fr")));
    setGroupSearch("");
  }

  async function updateGroupRole(groupId: string, role: string) {
    const previous = groupList;
    setGroupList((prev) => prev.map((g) => (g.groupId === groupId ? { ...g, role } : g)));
    try {
      await api(`/api/projects/${project.id}/groups`, "POST", { groupId, role });
      toast.success("Rôle du groupe mis à jour.");
    } catch (e) {
      setGroupList(previous);
      toast.error((e as Error).message);
    }
  }

  async function removeGroup(groupId: string) {
    await run(() => api(`/api/projects/${project.id}/groups?groupId=${encodeURIComponent(groupId)}`, "DELETE"), "Groupe retiré du projet.");
    setGroupList((prev) => prev.filter((g) => g.groupId !== groupId));
  }

  const managerGroups = groupList.filter((g) => g.role === "MANAGER").length;
  const managers = memberList.filter((m) => m.role === "MANAGER").length + managerGroups;
  const visibleSections = BASE_SECTIONS.filter((s) => {
    if (!canManage && s.managerOnly) return false;
    if (s.id === "champs" && !project.fieldsEnabled) return false;
    return true;
  });

  const tasksExportHref = useMemo(() => {
    const params = new URLSearchParams();
    if (expIncludeArchived) params.set("includeArchived", "1");
    if (expStatusId) params.set("statusId", expStatusId);
    params.set("advanced", expAdvanced ? "1" : "0");
    return `/api/projects/${project.id}/tasks-export.csv?${params.toString()}`;
  }, [project.id, expIncludeArchived, expStatusId, expAdvanced]);

  const timeExportHref = useMemo(() => {
    const params = new URLSearchParams();
    if (timeFrom) params.set("from", timeFrom);
    if (timeTo) params.set("to", timeTo);
    if (timeUserId) params.set("userId", timeUserId);
    const qs = params.toString();
    return `/api/projects/${project.id}/time-report.csv${qs ? `?${qs}` : ""}`;
  }, [project.id, timeFrom, timeTo, timeUserId]);

  const activeAdvancedModules = [
    project.epicsEnabled && "Epic",
    project.milestonesEnabled && "Jalon",
    project.timeEnabled && "Temps estimé / passé",
    project.fieldsEnabled && "Champs personnalisés",
  ].filter(Boolean) as string[];

  async function moveField(index: number, dir: -1 | 1) {
    const nextIndex = index + dir;
    if (nextIndex < 0 || nextIndex >= fields.length) return;
    const item = fields[index]!;
    const reordered = arrayMove(fields, index, nextIndex);
    setFields(reordered);
    const beforeId = reordered[nextIndex - 1]?.id ?? null;
    const afterId = reordered[nextIndex + 1]?.id ?? null;
    await run(() => api(`/api/projects/${project.id}/fields/${item.id}`, "PATCH", { beforeId, afterId }), "Ordre des champs enregistré.");
  }

  return (
    <div className="flex flex-col gap-6 md:flex-row md:items-start">
      <nav aria-label="Sections des réglages" className="flex shrink-0 gap-1 overflow-x-auto md:w-56 md:flex-col">
        {visibleSections.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            aria-current={section === s.id ? "page" : undefined}
            className={cn(
              "flex flex-col rounded-md px-3 py-2 text-left text-sm whitespace-nowrap transition-colors",
              section === s.id
                ? "bg-zinc-200/70 font-medium text-zinc-950 dark:bg-white/10 dark:text-white"
                : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100",
            )}
          >
            <span className="font-medium">{s.label}</span>
            <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">{s.hint}</span>
          </button>
        ))}
      </nav>

      <div className="min-w-0 flex-1 space-y-4">
        {section === "general" && (
          <Card title="Général" description="Informations essentielles et politique de conservation.">
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget);
                void patchProject({
                  name: String(d.get("name")),
                  visibility: String(d.get("visibility")) as Project["visibility"],
                  autoArchiveDays: (d.get("autoArchiveDays") === "jamais" ? null : Number(d.get("autoArchiveDays"))) as AutoArchiveDays,
                }, "Projet mis à jour.");
              }}
            >
              <Labeled label="Nom du projet" hint="Visible par les membres et les lecteurs du projet.">
                <Input name="name" defaultValue={project.name} required maxLength={100} className="w-full max-w-md" />
              </Labeled>
              <Labeled label="Visibilité" hint="Public interne : toutes les personnes connectées peuvent consulter. Privé : accès sur invitation.">
                <Select name="visibility" defaultValue={project.visibility} className="w-full max-w-md">
                  <option value="PRIVATE">{VISIBILITY_LABELS.PRIVATE}</option>
                  <option value="PUBLIC_INTERNAL">{VISIBILITY_LABELS.PUBLIC_INTERNAL}</option>
                </Select>
              </Labeled>
              <Labeled label="Auto-archivage des tâches terminées" hint="Les tâches terminées depuis ce délai sont masquées automatiquement du Kanban, sans suppression.">
                <Select name="autoArchiveDays" defaultValue={String(project.autoArchiveDays ?? "jamais")} className="w-full max-w-md">
                  <option value="jamais">Jamais</option>
                  {AUTO_ARCHIVE_OPTIONS.filter((v) => v !== null).map((v) => (
                    <option key={v} value={v}>{v} jours</option>
                  ))}
                </Select>
              </Labeled>
              <Button type="submit" loading={savingGeneral}>Enregistrer</Button>
            </form>
            <div className="mt-5 flex items-center justify-between gap-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Modèle de projet réutilisable</p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Permet de créer de nouveaux projets en dupliquant ce workflow, ces modules, étiquettes, champs et tâches modèles.
                </p>
              </div>
              <Switch
                checked={project.isTemplate}
                aria-label="Marquer ce projet comme modèle"
                onClick={() => void patchProject({ isTemplate: !project.isTemplate }, project.isTemplate ? "Retiré des modèles." : "Projet marqué comme modèle.")}
              />
            </div>
          </Card>
        )}

        {section === "modules" && (
          <Card title="Modules" description="Activez uniquement les fonctionnalités utiles à ce projet.">
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {MODULES.map((m) => (
                <li key={m.key} className="flex items-center justify-between gap-4 py-3">
                  <div>
                    <p className="font-medium text-zinc-800 dark:text-zinc-100">{m.title}</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">{m.description}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Switch
                      checked={project[m.key]}
                      disabled={savingModule === m.key}
                      aria-label={`Activer ${m.title}`}
                      onClick={() => void patchProject({ [m.key]: !project[m.key] } as Partial<Project>, `${m.title} mis à jour.`, m.key)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {section === "workflow" && (
          <>
            <Card title="Statuts du workflow" description="Glissez une ligne pour changer l’ordre d’affichage dans le Kanban. La poignée est utilisable au clavier.">
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext items={list.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                  <ul className="space-y-2">
                    {list.map((status) => (
                      <SortableStatus
                        key={status.id}
                        status={status}
                        others={list.filter((s) => s.id !== status.id)}
                        onPatch={patchStatus}
                        onDelete={() => {
                          setDeleteTarget(status);
                          setReassignTo("");
                        }}
                      />
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>
              <form
                className="mt-4 flex flex-wrap items-end gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-800"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = e.currentTarget;
                  const d = new FormData(f);
                  void run(async () => {
                    const r = await api(`/api/projects/${project.id}/statuses`, "POST", {
                      name: d.get("name"), color: d.get("color"), category: d.get("category"),
                    }) as { id: string };
                    setList((prev) => [...prev, {
                      id: r.id, name: String(d.get("name")), color: String(d.get("color")),
                      category: String(d.get("category")), position: prev.length, taskCount: 0,
                    }]);
                    f.reset();
                  }, "Statut créé.");
                }}
              >
                <Labeled label="Nouveau statut"><Input name="name" placeholder="Nom du statut" required maxLength={60} /></Labeled>
                <Labeled label="Couleur"><Input name="color" type="color" defaultValue="#71717a" className="h-9 w-14 p-1" /></Labeled>
                <Labeled label="Catégorie">
                  <Select name="category">
                    {Object.entries(CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                </Labeled>
                <Button type="submit" loading={busyAction}>Ajouter</Button>
              </form>
            </Card>
          </>
        )}

        {section === "etiquettes" && (
          <Card title="Étiquettes" description="Créez des étiquettes colorées pour catégoriser et filtrer les tâches du projet.">
            <div className="space-y-2">
              {tags.length === 0 && (
                <p className="rounded-md border border-dashed border-zinc-300 p-4 text-xs text-zinc-500 dark:border-zinc-700">
                  Aucune étiquette configurée pour ce projet.
                </p>
              )}
              {tags.map((t) => (
                <div key={t.id} className="space-y-2 rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="color"
                      defaultValue={t.color}
                      aria-label={`Couleur de ${t.name}`}
                      className="h-8 w-10 cursor-pointer rounded border border-zinc-200 p-0.5 dark:border-zinc-700"
                      onBlur={(e) => {
                        const nextColor = e.target.value;
                        if (nextColor === t.color) return;
                        setTags((prev) => prev.map((x) => (x.id === t.id ? { ...x, color: nextColor } : x)));
                        void run(async () => {
                          await api(`/api/projects/${project.id}/tags/${t.id}`, "PATCH", { color: nextColor });
                          void qc.invalidateQueries({ queryKey: ["board-aux", project.id] });
                          void qc.invalidateQueries({ queryKey: ["task-aux", project.id] });
                        }, "Couleur mise à jour.");
                      }}
                    />
                    <Input
                      defaultValue={t.name}
                      aria-label={`Nom de l'étiquette ${t.name}`}
                      maxLength={40}
                      className="min-w-40 flex-1"
                      onBlur={(e) => {
                        const nextName = e.target.value.trim();
                        if (!nextName || nextName === t.name) return;
                        setTags((prev) => prev.map((x) => (x.id === t.id ? { ...x, name: nextName } : x)));
                        void run(async () => {
                          await api(`/api/projects/${project.id}/tags/${t.id}`, "PATCH", { name: nextName });
                          void qc.invalidateQueries({ queryKey: ["board-aux", project.id] });
                          void qc.invalidateQueries({ queryKey: ["task-aux", project.id] });
                        }, "Étiquette renommée.");
                      }}
                    />
                    <span className="rounded bg-zinc-100 px-2 py-1 text-xs text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                      {t.taskCount} tâche(s)
                    </span>
                    <button
                      type="button"
                      aria-label={`Supprimer l'étiquette ${t.name}`}
                      onClick={() => setConfirmDeleteTagId(confirmDeleteTagId === t.id ? null : t.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  {confirmDeleteTagId === t.id && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-zinc-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-zinc-300">
                      <span>Supprimer « {t.name} » ? Elle sera retirée des tâches associées.</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => setConfirmDeleteTagId(null)} className="rounded px-2 py-1 text-zinc-600 hover:bg-white/60 dark:text-zinc-300 dark:hover:bg-zinc-800">
                          Annuler
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void run(async () => {
                              await api(`/api/projects/${project.id}/tags/${t.id}`, "DELETE");
                              setTags((prev) => prev.filter((x) => x.id !== t.id));
                              setConfirmDeleteTagId(null);
                              void qc.invalidateQueries({ queryKey: ["board-aux", project.id] });
                              void qc.invalidateQueries({ queryKey: ["task-aux", project.id] });
                            }, "Étiquette supprimée.");
                          }}
                          className="rounded bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-700"
                        >
                          Confirmer
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form
              className="mt-4 flex flex-wrap items-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const d = new FormData(form);
                const name = String(d.get("tagName") ?? "").trim();
                if (!name) return;
                await run(async () => {
                  const res = await api(`/api/projects/${project.id}/tags`, "POST", { name, color: newTagColor });
                  const created = res.tag as { id: string; name: string; color: string };
                  setTags((prev) => [...prev, { ...created, taskCount: 0 }].sort((a, b) => a.name.localeCompare(b.name)));
                  form.reset();
                  void qc.invalidateQueries({ queryKey: ["board-aux", project.id] });
                  void qc.invalidateQueries({ queryKey: ["task-aux", project.id] });
                }, "Étiquette ajoutée.");
              }}
            >
              <Labeled label="Nom de l'étiquette">
                <Input name="tagName" placeholder="Ex. Urgent, Backend, UI…" required maxLength={40} />
              </Labeled>
              <Labeled label="Couleur">
                <div className="flex h-9 items-center gap-1.5">
                  {STATUS_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Couleur ${c}`}
                      onClick={() => setNewTagColor(c)}
                      className={`h-5 w-5 rounded-full border-2 transition-transform ${newTagColor === c ? "scale-110 border-zinc-900 dark:border-white" : "border-transparent"}`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </Labeled>
              <Button type="submit" loading={busyAction}>Ajouter</Button>
            </form>
          </Card>
        )}

        {section === "modeles" && canManage && (
          <Card
            title="Modèles de tâches"
            description="Concevez des modèles autonomes (checklist, sous-tâches, description, priorité). Les modèles n’apparaissent jamais dans le Kanban, la Liste, le Gantt ou les statistiques."
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {templates.length} modèle{templates.length > 1 ? "s" : ""} configuré{templates.length > 1 ? "s" : ""}
              </span>
              <Button
                type="button"
                size="sm"
                onClick={() => setTemplateModal({ open: true, item: null })}
              >
                <Plus size={14} /> Nouveau modèle
              </Button>
            </div>

            {templates.length === 0 ? (
              <p className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                Aucun modèle de tâche configuré. Créez-en un ici ou utilisez « Enregistrer comme modèle » depuis une tâche existante.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {templates.map((tpl) => {
                  const isConfirming = confirmDeleteTemplateId === tpl.id;
                  const tplStatus = list.find((s) => s.id === tpl.statusId) ?? tpl.status;
                  return (
                    <li key={tpl.id} className="space-y-2 rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Bookmark size={14} className="shrink-0 text-zinc-500" />
                            <span className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                              {tpl.title}
                            </span>
                            {tpl.priority !== "NONE" && (
                              <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", PRIORITY_COLORS[tpl.priority])}>
                                {priorityLabel(tpl.priority)}
                              </span>
                            )}
                            {tplStatus && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: tplStatus.color }} />
                                {tplStatus.name}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500 dark:text-zinc-400">
                            <span className="inline-flex items-center gap-1">
                              <CheckSquare size={11} /> {tpl._count.checklist} checklist
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <ListTree size={11} /> {tpl._count.subtasks} sous-tâche{tpl._count.subtasks > 1 ? "s" : ""}
                            </span>
                            {project.timeEnabled && tpl.estimateMin && (
                              <span className="inline-flex items-center gap-1 font-mono">
                                <Clock size={11} /> {formatDuration(tpl.estimateMin)}
                              </span>
                            )}
                          </div>

                          {tpl.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {tpl.tags.map((tg) => (
                                <span
                                  key={tg.id}
                                  className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{ backgroundColor: `${tg.color}20`, color: tg.color }}
                                >
                                  {tg.name}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Modifier le modèle ${tpl.title}`}
                            onClick={() => { setConfirmDeleteTemplateId(null); setTemplateModal({ open: true, item: tpl }); }}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Supprimer le modèle ${tpl.title}`}
                            onClick={() => setConfirmDeleteTemplateId(isConfirming ? null : tpl.id)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {isConfirming && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-zinc-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-zinc-300">
                          <span>Supprimer définitivement le modèle « {tpl.title} » ? Les tâches déjà créées depuis ce modèle ne seront pas affectées.</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTemplateId(null)}
                              className="rounded px-2 py-1 text-zinc-600 hover:bg-white/60 dark:text-zinc-300 dark:hover:bg-zinc-800"
                            >
                              Annuler
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void run(async () => {
                                  await api(`/api/projects/${project.id}/task-templates/${tpl.id}`, "DELETE");
                                  setTemplates((prev) => prev.filter((x) => x.id !== tpl.id));
                                  setConfirmDeleteTemplateId(null);
                                  void qc.invalidateQueries({ queryKey: ["task-templates", project.id] });
                                }, "Modèle supprimé.");
                              }}
                              className="rounded bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-700"
                            >
                              Confirmer
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        )}

        {section === "champs" && project.fieldsEnabled && (
          <Card title="Champs personnalisés" description="Définissez des attributs typés éditables dans chaque tâche et filtrables dans la vue Liste.">
            <div className="space-y-2">
              {fields.length === 0 && (
                <p className="rounded-md border border-dashed border-zinc-300 p-4 text-xs text-zinc-500 dark:border-zinc-700">
                  Aucun champ personnalisé configuré pour ce projet.
                </p>
              )}
              {fields.map((f, idx) => (
                <div key={f.id} className="flex flex-wrap items-center gap-2 rounded-md border border-zinc-200 p-2.5 dark:border-zinc-800">
                  <div className="flex flex-col gap-0.5">
                    <button type="button" disabled={idx === 0} onClick={() => void moveField(idx, -1)} aria-label={`Monter ${f.name}`} className="text-zinc-400 hover:text-zinc-700 disabled:opacity-30 dark:hover:text-zinc-200"><ArrowUp size={13} /></button>
                    <button type="button" disabled={idx === fields.length - 1} onClick={() => void moveField(idx, 1)} aria-label={`Descendre ${f.name}`} className="text-zinc-400 hover:text-zinc-700 disabled:opacity-30 dark:hover:text-zinc-200"><ArrowDown size={13} /></button>
                  </div>
                  <Input
                    defaultValue={f.name}
                    aria-label={`Nom du champ ${f.name}`}
                    className="min-w-40 flex-1"
                    onBlur={(e) => {
                      const next = e.target.value.trim();
                      if (!next || next === f.name) return;
                      setFields((prev) => prev.map((x) => (x.id === f.id ? { ...x, name: next } : x)));
                      void run(() => api(`/api/projects/${project.id}/fields/${f.id}`, "PATCH", { name: next }), "Champ renommé.");
                    }}
                  />
                  <span className="rounded bg-zinc-100 px-2 py-1 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {FIELD_TYPE_LABELS[f.type]}
                  </span>
                  {f.type === "SELECT" && (
                    <Input
                      defaultValue={f.options.join(", ")}
                      aria-label={`Options de ${f.name}`}
                      placeholder="Option 1, Option 2"
                      className="min-w-48 flex-1 text-xs"
                      onBlur={(e) => {
                        const opts = e.target.value.split(",").map((s) => s.trim()).filter(Boolean);
                        if (!opts.length || opts.join(",") === f.options.join(",")) return;
                        setFields((prev) => prev.map((x) => (x.id === f.id ? { ...x, options: opts } : x)));
                        void run(() => api(`/api/projects/${project.id}/fields/${f.id}`, "PATCH", { options: opts }), "Options mises à jour.");
                      }}
                    />
                  )}
                  <button
                    type="button"
                    aria-label={`Supprimer le champ ${f.name}`}
                    onClick={() => {
                      if (!window.confirm(`Supprimer le champ « ${f.name} » et toutes ses valeurs ?`)) return;
                      void run(async () => {
                        await api(`/api/projects/${project.id}/fields/${f.id}`, "DELETE");
                        setFields((prev) => prev.filter((x) => x.id !== f.id));
                      }, "Champ supprimé.");
                    }}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>

            <form
              className="mt-4 flex flex-wrap items-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const d = new FormData(form);
                const name = String(d.get("fieldName") ?? "").trim();
                if (!name) return;
                const options = newFieldType === "SELECT"
                  ? newFieldOptions.split(",").map((s) => s.trim()).filter(Boolean)
                  : [];
                await run(async () => {
                  const res = await api(`/api/projects/${project.id}/fields`, "POST", {
                    name,
                    type: newFieldType,
                    options,
                  });
                  setFields((prev) => [...prev, res.field as CustomFieldDef]);
                  form.reset();
                  setNewFieldOptions("");
                }, "Champ personnalisé ajouté.");
              }}
            >
              <Labeled label="Nom du champ">
                <Input name="fieldName" placeholder="Ex. Client, Budget, Revue…" required maxLength={60} />
              </Labeled>
              <Labeled label="Type">
                <Select value={newFieldType} onChange={(e) => setNewFieldType(e.target.value as FieldType)} aria-label="Type de champ">
                  {FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABELS[t]}</option>)}
                </Select>
              </Labeled>
              {newFieldType === "SELECT" && (
                <Labeled label="Options (séparées par des virgules)">
                  <Input
                    value={newFieldOptions}
                    onChange={(e) => setNewFieldOptions(e.target.value)}
                    placeholder="Petit, Moyen, Grand"
                    required
                  />
                </Labeled>
              )}
              <Button type="submit" loading={busyAction}>Ajouter</Button>
            </form>
          </Card>
        )}

        {section === "membres" && (
          <div className="space-y-6">
          <Card title="Membres du projet" description="Plusieurs Chefs de projet peuvent coexister. Les rôles sont modifiables en direct ; le dernier Chef de projet actif ne peut pas être retiré.">
            <div className="relative mb-4">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher un collaborateur de l’entreprise…"
                aria-label="Rechercher un collaborateur"
                className="w-full pl-9"
              />
              {search.trim() && (
                <ul className="absolute left-0 top-full z-20 mt-1 w-full rounded-md border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-800">
                  {available.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => void addMember(c, "MEMBER")}
                        className="flex w-full items-center gap-3 rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
                      >
                        <Avatar name={c.name} />
                        <span className="flex-1"><span className="block">{c.name}</span><span className="text-xs text-zinc-500">{c.email}</span></span>
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Ajouter</span>
                      </button>
                    </li>
                  ))}
                  {!available.length && <li className="px-2 py-2 text-xs text-zinc-500">Aucun collaborateur disponible.</li>}
                </ul>
              )}
            </div>
            <ul className="space-y-2">
              {memberList.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center gap-3 rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
                  <Avatar name={m.user.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-zinc-800 dark:text-zinc-100">{m.user.name}</span>
                    <span className="block truncate text-xs text-zinc-500">{m.user.email}</span>
                  </span>
                  <Select
                    aria-label={`Rôle de ${m.user.name}`}
                    value={m.role}
                    onChange={(e) => void updateMember(m.userId, e.target.value)}
                    className="text-xs"
                  >
                    {Object.entries(ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                  <button
                    type="button"
                    aria-label={`Retirer ${m.user.name}`}
                    disabled={m.role === "MANAGER" && managers <= 1}
                    onClick={() => void removeMember(m.userId)}
                    className="rounded p-1.5 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 disabled:opacity-40 dark:hover:bg-zinc-700"
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
              {!memberList.length && <li className="text-xs text-zinc-400">Aucun membre individuel.</li>}
            </ul>
          </Card>

          <Card title="Groupes rattachés" description="Affectez un groupe entier au projet. Si un collaborateur appartient à plusieurs groupes ou dispose d’un accès direct, le rôle le plus élevé s’applique.">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <Input
                  value={groupSearch}
                  onChange={(e) => setGroupSearch(e.target.value)}
                  placeholder="Rechercher un groupe à rattacher…"
                  aria-label="Rechercher un groupe"
                  className="w-full pl-9"
                />
                {groupSearch.trim() && (
                  <ul className="absolute left-0 top-full z-20 mt-1 w-full rounded-md border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-800">
                    {availableGroups.map((g) => (
                      <li key={g.id}>
                        <button
                          type="button"
                          onClick={() => void addGroup(g, newGroupRole)}
                          className="flex w-full items-center gap-3 rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
                        >
                          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-300">
                            <UsersRound size={14} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{g.name}</span>
                            <span className="text-xs text-zinc-500">{g.memberCount} membre{g.memberCount > 1 ? "s" : ""}</span>
                          </span>
                          <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Ajouter</span>
                        </button>
                      </li>
                    ))}
                    {!availableGroups.length && <li className="px-2 py-2 text-xs text-zinc-500">Aucun groupe disponible.</li>}
                  </ul>
                )}
              </div>
              <Select
                aria-label="Rôle par défaut du groupe ajouté"
                value={newGroupRole}
                onChange={(e) => setNewGroupRole(e.target.value)}
                className="text-xs"
              >
                {Object.entries(ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
            </div>
            <ul className="space-y-2">
              {groupList.map((gm) => (
                <li key={gm.groupId} className="flex flex-wrap items-center gap-3 rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-300">
                    <UsersRound size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">{gm.group.name}</span>
                    <span className="block truncate text-xs text-zinc-500">
                      {gm.group.memberCount} membre{gm.group.memberCount > 1 ? "s" : ""}
                      {gm.group.description ? ` · ${gm.group.description}` : ""}
                    </span>
                  </span>
                  <Select
                    aria-label={`Rôle du groupe ${gm.group.name}`}
                    value={gm.role}
                    onChange={(e) => void updateGroupRole(gm.groupId, e.target.value)}
                    className="text-xs"
                  >
                    {Object.entries(ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                  <button
                    type="button"
                    aria-label={`Retirer le groupe ${gm.group.name}`}
                    onClick={() => void removeGroup(gm.groupId)}
                    className="rounded p-1.5 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700"
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
              {!groupList.length && (
                <li className="text-xs text-zinc-400">
                  {allGroups.length ? "Aucun groupe rattaché à ce projet." : "Aucun groupe créé dans l’administration."}
                </li>
              )}
            </ul>
          </Card>
          </div>
        )}

        {section === "exports" && (
          <div className="space-y-5">
            <Card
              title="Export des tâches (CSV Excel FR)"
              description="Téléchargez les tâches du projet au format CSV (UTF-8 avec BOM, séparateur point-virgule, protection anti-injection de formules). Les modèles de tâches sont toujours exclus."
            >
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Labeled label="Filtrer par statut">
                    <Select
                      aria-label="Filtrer l'export par statut"
                      value={expStatusId}
                      onChange={(e) => setExpStatusId(e.target.value)}
                      className="w-full text-xs"
                    >
                      <option value="">Tous les statuts</option>
                      {list.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </Select>
                  </Labeled>
                </div>

                <div className="space-y-2.5 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs text-zinc-700 dark:text-zinc-200">
                    <input
                      type="checkbox"
                      checked={expIncludeArchived}
                      onChange={(e) => setExpIncludeArchived(e.target.checked)}
                    />
                    Inclure les tâches archivées
                  </label>
                  <label className="flex cursor-pointer items-start gap-2.5 text-xs text-zinc-700 dark:text-zinc-200">
                    <input
                      type="checkbox"
                      checked={expAdvanced}
                      onChange={(e) => setExpAdvanced(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      Inclure les colonnes avancées des modules actifs
                      {activeAdvancedModules.length > 0 ? (
                        <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                          Colonnes ajoutées : {activeAdvancedModules.join(", ")}
                        </span>
                      ) : (
                        <span className="block text-[11px] text-zinc-400">
                          Aucun module avancé activé sur ce projet.
                        </span>
                      )}
                    </span>
                  </label>
                </div>

                <div className="pt-1">
                  <a
                    href={tasksExportHref}
                    download
                    className="inline-flex items-center gap-2 rounded-md bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                  >
                    <FileSpreadsheet size={14} /> Télécharger les tâches (CSV)
                  </a>
                </div>
              </div>
            </Card>

            {project.timeEnabled && (
              <Card
                title="Export du rapport de temps (CSV)"
                description="Exporte toutes les saisies de temps du projet (date, collaborateur, tâche, durée en minutes et formatée, commentaire)."
              >
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Labeled label="Du (facultatif)">
                      <Input
                        type="date"
                        aria-label="Date de début du rapport de temps"
                        value={timeFrom}
                        onChange={(e) => setTimeFrom(e.target.value)}
                        className="w-full text-xs"
                      />
                    </Labeled>
                    <Labeled label="Au (facultatif)">
                      <Input
                        type="date"
                        aria-label="Date de fin du rapport de temps"
                        value={timeTo}
                        onChange={(e) => setTimeTo(e.target.value)}
                        className="w-full text-xs"
                      />
                    </Labeled>
                    <Labeled label="Collaborateur">
                      <Select
                        aria-label="Filtrer le rapport de temps par collaborateur"
                        value={timeUserId}
                        onChange={(e) => setTimeUserId(e.target.value)}
                        className="w-full text-xs"
                      >
                        <option value="">Tous les collaborateurs</option>
                        {collaborators.map((u) => (
                          <option key={u.id} value={u.id}>{u.name}</option>
                        ))}
                      </Select>
                    </Labeled>
                  </div>
                  {timeFrom && timeTo && timeFrom > timeTo && (
                    <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                      La date de début doit précéder la date de fin.
                    </p>
                  )}
                  <div className="pt-1">
                    <a
                      href={timeFrom && timeTo && timeFrom > timeTo ? undefined : timeExportHref}
                      download
                      aria-disabled={Boolean(timeFrom && timeTo && timeFrom > timeTo)}
                      className={cn(
                        "inline-flex items-center gap-2 rounded-md bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white",
                        timeFrom && timeTo && timeFrom > timeTo && "pointer-events-none opacity-40",
                      )}
                    >
                      <Download size={14} /> Télécharger le rapport de temps (CSV)
                    </a>
                  </div>
                </div>
              </Card>
            )}

            <Card
              title="Sauvegarde structurée (JSON)"
              description="Export complet des statuts, étiquettes, modules actifs et tâches réelles du projet dans un fichier JSON exploitable hors ligne."
            >
              <a
                href={`/api/projects/${project.id}/export.json`}
                download
                className="inline-flex items-center gap-2 rounded-md border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:shadow-none dark:hover:bg-zinc-800"
              >
                <FileJson size={14} /> Télécharger la sauvegarde (JSON)
              </a>
            </Card>
          </div>
        )}

        {section === "danger" && canManage && (
          <>
          <Card title="Supprimer toutes les tâches d'un statut" description="Réservé aux chefs de projet. Les pièces jointes sur disque sont aussi supprimées." danger>
            <div className="flex flex-wrap items-end gap-3 border-t border-zinc-200/80 pt-4 dark:border-zinc-800">
              <Labeled label="Statut" hint="Le nombre exact de tâches sera affiché avant confirmation.">
                <Select value={massTarget?.id ?? ""} onChange={(e) => setMassTarget(list.find((s) => s.id === e.target.value) ?? null)} className="w-full">
                  <option value="">Choisir un statut…</option>
                  {list.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.taskCount})</option>)}
                </Select>
              </Labeled>
              <Button variant="destructive" disabled={!massTarget || massTarget.taskCount === 0} onClick={() => setMassConfirm(true)}>
                Supprimer les tâches
              </Button>
            </div>
          </Card>
          <Card title="Supprimer le projet" description="Cette action est définitive : tâches, commentaires, fichiers et historique seront supprimés." danger>
            <div className="flex flex-wrap items-end gap-3 border-t border-zinc-200/80 pt-4 dark:border-zinc-800">
              <Labeled label="Confirmation" hint='Tapez « SUPPRIMER » pour activer le bouton.'>
                <Input value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} placeholder="SUPPRIMER" aria-label="Confirmation" />
              </Labeled>
              <Button
                variant="destructive"
                loading={busyAction}
                disabled={confirmDelete !== "SUPPRIMER"}
                onClick={() => void run(async () => {
                  await api(`/api/projects/${project.id}`, "DELETE");
                  router.push("/");
                }, "Projet supprimé.")}
              >
                Supprimer définitivement
              </Button>
            </div>
          </Card>
          </>
        )}
      </div>

      {massConfirm && massTarget && massTarget.taskCount > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Supprimer les tâches du statut">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-red-200 bg-white p-5 shadow-xl dark:border-red-900/50 dark:bg-zinc-900">
            <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-900 dark:text-zinc-100">
              <AlertTriangle size={16} className="shrink-0 text-red-500" />
              Supprimer les tâches de « {massTarget.name} » ?
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-300">{massTarget.taskCount} tâche(s) et leurs pièces jointes seront définitivement supprimées.</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setMassConfirm(false)}>Annuler</Button>
              <Button variant="destructive" loading={busyAction} onClick={() => void run(async () => {
                await api(`/api/projects/${project.id}/statuses/${massTarget.id}/tasks`, "DELETE", { expectedCount: massTarget.taskCount });
                setList((prev) => prev.map((s) => s.id === massTarget.id ? { ...s, taskCount: 0 } : s));
                setMassConfirm(false);
                setMassTarget(null);
              }, "Tâches supprimées.")}>Confirmer la suppression</Button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label="Supprimer le statut">
          <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Supprimer « {deleteTarget.name} » ?</h2>
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
              {deleteTarget.taskCount === 0
                ? "Ce statut ne contient aucune tâche. Il sera supprimé sans autre effet."
                : `${deleteTarget.taskCount} tâche(s) y sont rattachées. Choisissez le statut vers lequel les réaffecter.`}
            </p>
            {deleteTarget.taskCount > 0 && (
              <div className="mt-4">
                <Labeled label="Statut cible de réaffectation">
                  <Select value={reassignTo} onChange={(e) => setReassignTo(e.target.value)} className="w-full">
                    <option value="">Choisir un statut…</option>
                    {othersOf(list, deleteTarget.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </Labeled>
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDeleteTarget(null)}>Annuler</Button>
              <Button
                variant="destructive"
                loading={busyAction}
                disabled={deleteTarget.taskCount > 0 && !reassignTo}
                onClick={() => void run(async () => {
                  await api(`/api/projects/${project.id}/statuses/${deleteTarget.id}`, "DELETE", {
                    targetStatusId: reassignTo || null,
                  });
                  setList((prev) => prev.filter((s) => s.id !== deleteTarget.id));
                  setDeleteTarget(null);
                }, "Statut supprimé.")}
              >
                Confirmer la suppression
              </Button>
            </div>
          </div>
        </div>
      )}
      {templateModal && (
        <TaskTemplateModal
          projectId={project.id}
          template={templateModal.item}
          statuses={list}
          tags={tags}
          timeEnabled={project.timeEnabled}
          onSaved={(saved) => {
            setTemplates((prev) => {
              const exists = prev.some((x) => x.id === saved.id);
              return exists ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved];
            });
            toast.success(templateModal.item ? "Modèle mis à jour." : "Modèle créé.");
            void qc.invalidateQueries({ queryKey: ["task-templates", project.id] });
            router.refresh();
          }}
          onClose={() => setTemplateModal(null)}
        />
      )}
    </div>
  );
}

function othersOf(list: Status[], id: string) {
  return list.filter((s) => s.id !== id);
}

function Card({ title, description, children, danger }: {
  title: string; description: string; children: React.ReactNode; danger?: boolean;
}) {
  return (
    <section className={cn(
      "rounded-xl border bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:bg-zinc-900 dark:shadow-none",
      danger ? "border-red-200 dark:border-red-900/50" : "border-zinc-200 dark:border-zinc-800",
    )}>
      <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-900 dark:text-zinc-100">
        {danger && <AlertTriangle size={16} className="shrink-0 text-red-500" />}
        {title}
      </h2>
      <p className="mb-4 mt-1 text-xs text-zinc-500 dark:text-zinc-400">{description}</p>
      {children}
    </section>
  );
}

function Labeled({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-zinc-700 dark:text-zinc-200">{label}</span>
      {hint && <span className="text-xs text-zinc-500 dark:text-zinc-400">{hint}</span>}
      {children}
    </label>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-xs font-semibold text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
      {initials(name)}
    </span>
  );
}

function SortableStatus({ status, others, onPatch, onDelete }: {
  status: Status;
  others: Status[];
  onPatch: (id: string, patch: Partial<Status>, success?: string) => Promise<void>;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: status.id });
  const [colorOpen, setColorOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!colorOpen) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setColorOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [colorOpen]);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-md border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900",
        isDragging && "z-10 shadow-lg ring-1 ring-zinc-400 dark:ring-zinc-600",
      )}
    >
      <button
        type="button"
        aria-label={`Déplacer ${status.name}`}
        {...attributes}
        {...listeners}
        className="cursor-grab rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 active:cursor-grabbing dark:hover:bg-zinc-800"
      >
        <GripVertical size={16} />
      </button>
      <div className="relative" ref={ref}>
        <button
          type="button"
          aria-label={`Choisir la couleur de ${status.name}`}
          onClick={() => setColorOpen((open) => !open)}
          className="h-6 w-6 rounded-full border border-zinc-300 dark:border-zinc-600"
          style={{ backgroundColor: status.color }}
        />
        {colorOpen && (
          <div className="absolute left-0 top-full z-20 mt-1 w-max rounded-md border border-zinc-200 bg-white p-2 shadow-lg dark:border-zinc-700 dark:bg-zinc-800">
            <div className="grid grid-cols-5 gap-1">
              {STATUS_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`Couleur ${color}`}
                  onClick={() => {
                    void onPatch(status.id, { color }, "Couleur mise à jour.");
                    setColorOpen(false);
                  }}
                  className="h-5 w-5 rounded-full border border-zinc-200 dark:border-zinc-600"
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
            <Input
              type="color"
              aria-label="Couleur personnalisée"
              value={status.color}
              onChange={(e) => void onPatch(status.id, { color: e.target.value }, "Couleur mise à jour.")}
              className="mt-2 h-8 w-full p-1"
            />
          </div>
        )}
      </div>
      <Input
        aria-label={`Nom du statut ${status.name}`}
        defaultValue={status.name}
        key={`name-${status.id}-${status.name}`}
        onBlur={(e) => {
          const value = e.currentTarget.value.trim();
          if (value && value !== status.name) void onPatch(status.id, { name: value });
        }}
        className="w-full min-w-0 flex-1"
      />
      <Select
        aria-label={`Catégorie du statut ${status.name}`}
        value={status.category}
        onChange={(e) => void onPatch(status.id, { category: e.target.value }, "Catégorie mise à jour.")}
        className="text-xs"
      >
        {Object.entries(CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
      <span className="rounded-full bg-zinc-100 px-2 py-1 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
        {status.taskCount} tâche{status.taskCount > 1 ? "s" : ""}
      </span>
      {others.length > 0 && (
        <button
          type="button"
          aria-label={`Supprimer ${status.name}`}
          onClick={onDelete}
          className="rounded p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800"
        >
          <Trash2 size={15} />
        </button>
      )}
    </li>
  );
}
