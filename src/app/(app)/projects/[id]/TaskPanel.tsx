"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bookmark, Check, Clock, Copy, Loader2, Paperclip, Plus, Send, Trash2, X } from "lucide-react";
import type { FieldType } from "@prisma/client";
import RichTextEditor from "@/components/tasks/RichTextEditor";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/ToastProvider";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { formatActivity, activityDetailValue } from "@/lib/activity-format";
import { extractFieldValue } from "@/lib/custom-fields";
import { formatDuration, parseDurationMinutes, timeProgress } from "@/lib/duration";
import { sameMarkdown } from "@/lib/markdown";
import { STATUS_COLORS } from "@/lib/settings-labels";

type UserLite = { id: string; name: string; email: string };
type CustomFieldDef = { id: string; name: string; type: FieldType; options: string[] };
type CustomFieldVal = {
  fieldId: string;
  textValue: string | null;
  numberValue: number | null;
  dateValue: string | null;
  boolValue: boolean | null;
  userValue: string | null;
};
type TimeEntryItem = {
  id: string;
  userId: string;
  minutes: number;
  date: string;
  comment: string | null;
  user: { id: string; name: string };
};

type TaskDetail = {
  id: string;
  number: number;
  title: string;
  description: string;
  statusId: string;
  priority: string;
  startDate: string | null;
  dueDate: string | null;
  estimateMin: number | null;
  isTemplate: boolean;
  completedAt: string | null;
  archivedAt: string | null;
  ownerId: string;
  parentId: string | null;
  epicId: string | null;
  milestoneId: string | null;
  project: {
    id: string;
    epicsEnabled: boolean;
    milestonesEnabled?: boolean;
    depsEnabled: boolean;
    timeEnabled?: boolean;
    fieldsEnabled?: boolean;
    fields?: CustomFieldDef[];
  };
  status: { id: string; name: string; color: string };
  epic: { id: string; title: string } | null;
  milestone?: { id: string; title: string; dueDate: string; status: string; color: string | null } | null;
  owner: UserLite;
  assignees: { user: UserLite }[];
  tags: { id: string; name: string; color: string }[];
  checklist: { id: string; label: string; done: boolean; rank: string }[];
  subtasks: { id: string; number: number; title: string; statusId: string }[];
  comments: { id: string; body: string; createdAt: string; author: UserLite }[];
  attachments: { id: string; fileName: string; mimeType: string; size: number; createdAt: string; uploader: { name: string } }[];
  timeEntries?: TimeEntryItem[];
  fieldValues?: CustomFieldVal[];
  activities: { id: string; field: string; oldValue: unknown; newValue: unknown; createdAt: string; actor: { name: string } }[];
  currentUserId?: string;
  canDelete?: boolean;
  blocking: { blocked: { id: string; number: number; title: string } }[];
  blockedBy: { blocker: { id: string; number: number; title: string } }[];
};

type Option = { id: string; name: string; color?: string };
type BoardData = { statuses: Option[]; tasks: { id: string; number: number; title: string; statusId: string }[] };

const PRIORITIES = ["NONE", "LOW", "NORMAL", "HIGH", "URGENT"];
const PRIORITY_LABEL: Record<string, string> = { NONE: "Aucune", LOW: "Basse", NORMAL: "Normale", HIGH: "Haute", URGENT: "Urgente" };

async function request(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const r = await fetch(url, init);
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { error?: string } | null;
    const err = new Error(j?.error || `Erreur ${r.status}`) as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return (await r.json().catch(() => ({}))) as Record<string, unknown>;
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function asDate(value: string | null): string {
  return value ? value.slice(0, 10) : "";
}

function toIso(value: string): string | null {
  return value ? new Date(`${value}T00:00:00.000Z`).toISOString() : null;
}

type SaveState = "saved" | "pending" | "saving";

type Action =
  | { kind: "checklist-add"; label: string }
  | { kind: "checklist-update"; itemId: string; done?: boolean }
  | { kind: "checklist-delete"; itemId: string }
  | { kind: "assignees"; userIds: string[] }
  | { kind: "tags"; tagIds: string[] }
  | { kind: "dependency-add"; blockerId: string; blockedId: string }
  | { kind: "dependency-remove"; blockerId: string; blockedId: string }
  | { kind: "comment"; body: string }
  | { kind: "subtask"; title: string };

export default function TaskPanel({
  projectId,
  taskId,
  readOnly,
  canManage = false,
  onClose,
  onNavigate,
}: {
  projectId: string;
  taskId: string;
  readOnly: boolean;
  canManage?: boolean;
  onClose: () => void;
  onNavigate: (taskId: string) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const taskKey = ["task", taskId];

  const { data, isLoading, error: taskError } = useQuery({
    queryKey: taskKey,
    retry: (count, err) => ((err as { status?: number })?.status === 404 ? false : count < 2),
    queryFn: async () => {
      const res = (await request(`/api/tasks/${taskId}`)) as { task: TaskDetail; currentUserId?: string; canDelete?: boolean };
      return { ...res.task, currentUserId: res.currentUserId, canDelete: res.canDelete };
    },
  });
  const currentUserId = data?.currentUserId;
  const currentUserIdRef = useRef<string | undefined>(undefined);
  currentUserIdRef.current = currentUserId;
  const deletedNoticeShownRef = useRef(false);
  const selfDeletingRef = useRef(false);
  const lastRemoteActorRef = useRef<string | null>(null);
  const allowDelete = !readOnly && (data?.canDelete ?? canManage);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateConflict, setTemplateConflict] = useState<{ id: string; title: string } | null>(null);
  const templateNameRef = useRef<HTMLInputElement>(null);

  const { data: projectTemplates = [] } = useQuery<{ id: string; title: string }[]>({
    queryKey: ["task-templates", projectId],
    enabled: saveTemplateOpen,
    queryFn: async () => {
      const res = await request(`/api/projects/${projectId}/task-templates`).catch(() => ({ templates: [] }));
      return Array.isArray(res.templates) ? (res.templates as { id: string; title: string }[]) : [];
    },
  });

  const { data: aux } = useQuery({
    queryKey: ["task-aux", projectId],
    queryFn: async () => {
      const [users, tags, board, milestones] = await Promise.all([
        request(`/api/projects/${projectId}/collaborators`),
        request(`/api/projects/${projectId}/tags`),
        request(`/api/projects/${projectId}`),
        request(`/api/projects/${projectId}/milestones`).catch(() => ({ milestones: [] })),
      ]);
      const boardObj = (board ?? {}) as Partial<BoardData>;
      return {
        users: Array.isArray(users.users) ? (users.users as UserLite[]) : [],
        tags: Array.isArray(tags.tags) ? (tags.tags as { id: string; name: string; color: string }[]) : [],
        milestones: Array.isArray(milestones.milestones)
          ? (milestones.milestones as { id: string; title: string; dueDate: string; status: string }[])
          : [],
        board: {
          statuses: Array.isArray(boardObj.statuses) ? boardObj.statuses : [],
          tasks: Array.isArray(boardObj.tasks) ? boardObj.tasks : [],
        },
      };
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (saveTemplateOpen) setSaveTemplateOpen(false);
        else if (confirmDeleteOpen) setConfirmDeleteOpen(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, confirmDeleteOpen, saveTemplateOpen]);

  // Ferme proprement le panneau si un autre utilisateur supprime la tâche (ou en suppression de masse).
  useEffect(() => {
    if (deletedNoticeShownRef.current || selfDeletingRef.current) return;
    if ((taskError as { status?: number } | null)?.status === 404) {
      deletedNoticeShownRef.current = true;
      toast.info("Cette tâche a été supprimée");
      onClose();
    }
  }, [taskError, toast, onClose]);

  useRealtimeSync({
    url: `/api/projects/${projectId}/events`,
    onEvent: (ev) => {
      if (ev.type === "task.deleted" && ev.taskId === taskId) {
        if (!selfDeletingRef.current && !deletedNoticeShownRef.current) {
          deletedNoticeShownRef.current = true;
          toast.info("Cette tâche a été supprimée");
          onClose();
        }
        return;
      }
      if (ev.type === "task.updated" && ev.taskId === taskId && ev.actorId && ev.actorId !== currentUserIdRef.current) {
        lastRemoteActorRef.current = ev.actorName || "un autre utilisateur";
      }
    },
    onSync: () => {
      void qc.invalidateQueries({ queryKey: taskKey });
      void qc.invalidateQueries({ queryKey: ["task-aux", projectId] });
      void qc.invalidateQueries({ queryKey: ["epics", projectId] });
      void qc.invalidateQueries({ queryKey: ["milestones", projectId] });
    },
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: taskKey });
    void qc.invalidateQueries({ queryKey: ["board", projectId] });
    void qc.invalidateQueries({ queryKey: ["project-tasks", projectId] });
    void qc.invalidateQueries({ queryKey: ["project-overview", projectId] });
    void qc.invalidateQueries({ queryKey: ["milestones", projectId] });
    void qc.invalidateQueries({ queryKey: ["task-templates", projectId] });
    void qc.invalidateQueries({ queryKey: ["archives", projectId] });
    void qc.invalidateQueries({ queryKey: ["me-tasks"] });
  };

  const patch = useMutation({
    mutationFn: async (v: { patch: Record<string, unknown> }) => {
      await request(`/api/tasks/${taskId}`, json("PATCH", v.patch));
    },
    onMutate: ({ patch: changes }) => {
      const previous = qc.getQueryData<TaskDetail>(taskKey);
      if (previous) {
        const next = { ...previous };
        if (typeof changes.title === "string") next.title = changes.title;
        if (typeof changes.description === "string") next.description = changes.description;
        if (typeof changes.priority === "string") next.priority = changes.priority;
        if (typeof changes.statusId === "string") next.statusId = changes.statusId;
        if ("startDate" in changes) next.startDate = changes.startDate as string | null;
        if ("dueDate" in changes) next.dueDate = changes.dueDate as string | null;
        if ("milestoneId" in changes) next.milestoneId = changes.milestoneId as string | null;
        qc.setQueryData(taskKey, next);
      }
      return { previous };
    },
    onError: (e, _v, ctx) => {
      toast.error(e.message);
      if (ctx?.previous) qc.setQueryData(taskKey, ctx.previous);
    },
    onSettled: invalidate,
  });

  const action = useMutation({
    mutationFn: async (v: Action) => {
      switch (v.kind) {
        case "checklist-add":
          return request(`/api/tasks/${taskId}/checklist`, json("POST", { label: v.label }));
        case "checklist-update":
          return request(`/api/tasks/${taskId}/checklist/${v.itemId}`, json("PATCH", { done: v.done }));
        case "checklist-delete":
          return request(`/api/tasks/${taskId}/checklist/${v.itemId}`, { method: "DELETE" });
        case "assignees":
          return request(`/api/tasks/${taskId}/assignees`, json("PUT", { userIds: v.userIds }));
        case "tags":
          return request(`/api/tasks/${taskId}/tags`, json("PUT", { tagIds: v.tagIds }));
        case "dependency-add":
          return request(`/api/tasks/${taskId}/dependencies`, json("POST", { blockerId: v.blockerId, blockedId: v.blockedId }));
        case "dependency-remove":
          return request(`/api/tasks/${taskId}/dependencies`, { method: "DELETE", ...json("DELETE", { blockerId: v.blockerId, blockedId: v.blockedId }) });
        case "comment":
          return request(`/api/tasks/${taskId}/comments`, json("POST", { body: v.body }));
        case "subtask":
          return request(`/api/tasks/${taskId}/subtasks`, json("POST", { title: v.title }));
      }
    },
    onMutate: (v) => {
      const previous = qc.getQueryData<TaskDetail>(taskKey);
      if (previous) {
        if (v.kind === "checklist-update") {
          qc.setQueryData<TaskDetail>(taskKey, {
            ...previous,
            checklist: previous.checklist.map((i) => (i.id === v.itemId ? { ...i, done: !!v.done } : i)),
          });
        }
        if (v.kind === "assignees" && aux) {
          qc.setQueryData<TaskDetail>(taskKey, {
            ...previous,
            assignees: v.userIds.map((id) => ({
              user: aux.users.find((u) => u.id === id) ?? { id, name: id, email: "" },
            })),
          });
        }
        if (v.kind === "tags" && aux) {
          qc.setQueryData<TaskDetail>(taskKey, {
            ...previous,
            tags: v.tagIds.map((id) => aux.tags.find((t) => t.id === id)).filter((t): t is { id: string; name: string; color: string } => !!t),
          });
        }
      }
      return { previous };
    },
    onError: (e, _v, ctx) => {
      toast.error(e.message);
      if (ctx?.previous) qc.setQueryData(taskKey, ctx.previous);
    },
    onSettled: invalidate,
  });

  const archive = useMutation({
    mutationFn: async (value: boolean) => {
      await request(`/api/tasks/${taskId}/archive`, json("PATCH", { archived: value }));
    },
    onMutate: (value) => {
      const previous = qc.getQueryData<TaskDetail>(taskKey);
      if (previous) qc.setQueryData<TaskDetail>(taskKey, { ...previous, archivedAt: value ? new Date().toISOString() : null });
      return { previous };
    },
    onSuccess: (_d, value) => toast.success(value ? "Tâche archivée." : "Tâche restaurée."),
    onError: (e, _v, ctx) => {
      toast.error(e.message);
      if (ctx?.previous) qc.setQueryData(taskKey, ctx.previous);
    },
    onSettled: invalidate,
  });

  const removeAttachment = useMutation({
    mutationFn: async (attachmentId: string) => {
      await request(`/api/attachments/${attachmentId}`, { method: "DELETE" });
    },
    onSuccess: () => toast.success("Pièce jointe supprimée."),
    onError: (e) => toast.error((e as Error).message),
    onSettled: invalidate,
  });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.set("file", file);
      await request(`/api/tasks/${taskId}/attachments`, { method: "POST", body: form });
    },
    onSuccess: () => toast.success("Pièce jointe ajoutée."),
    onError: (e) => toast.error(e.message),
    onSettled: invalidate,
  });

  const addTime = useMutation({
    mutationFn: async (payload: { duration: string; date: string; comment?: string }) => {
      await request(`/api/tasks/${taskId}/time`, json("POST", payload));
    },
    onSuccess: () => toast.success("Temps enregistré."),
    onError: (e) => toast.error(e.message),
    onSettled: invalidate,
  });

  const deleteTime = useMutation({
    mutationFn: async (entryId: string) => {
      await request(`/api/tasks/${taskId}/time/${entryId}`, { method: "DELETE" });
    },
    onSuccess: () => toast.success("Saisie supprimée."),
    onError: (e) => toast.error(e.message),
    onSettled: invalidate,
  });

  const setFieldValue = useMutation({
    mutationFn: async ({ fieldId, value }: { fieldId: string; value: unknown }) => {
      await request(`/api/tasks/${taskId}/fields/${fieldId}`, json("PUT", { value }));
    },
    onError: (e) => toast.error(e.message),
    onSettled: invalidate,
  });

  const duplicate = useMutation({
    mutationFn: async () => {
      const res = await request(`/api/tasks/${taskId}/duplicate`, json("POST", {}));
      return res as { id: string };
    },
    onSuccess: (res) => {
      invalidate();
      toast.success("Tâche dupliquée.");
      if (res.id) onNavigate(res.id);
    },
    onError: (e) => toast.error(e.message),
  });

  const saveAsTemplate = useMutation({
    mutationFn: async ({ title, overwriteTemplateId }: { title: string; overwriteTemplateId?: string }) => {
      const res = await fetch(`/api/projects/${projectId}/task-templates`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({
          sourceTaskId: taskId,
          title: title.trim(),
          ...(overwriteTemplateId ? { overwriteTemplateId } : {}),
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        existingTemplateId?: string;
        existingTemplateTitle?: string;
        updated?: boolean;
        template?: { id: string; title: string };
      };
      if (res.status === 409 && payload.existingTemplateId) {
        return {
          conflict: {
            id: payload.existingTemplateId,
            title: payload.existingTemplateTitle ?? title.trim(),
          },
        } as const;
      }
      if (!res.ok) throw new Error(payload.error ?? `Erreur ${res.status}`);
      return {
        conflict: null,
        updated: Boolean(payload.updated || overwriteTemplateId),
        savedTitle: payload.template?.title ?? title.trim(),
      } as const;
    },
    onSuccess: (result) => {
      if (result.conflict) {
        setTemplateConflict(result.conflict);
        return;
      }
      setSaveTemplateOpen(false);
      setTemplateConflict(null);
      void qc.invalidateQueries({ queryKey: ["task-templates", projectId] });
      toast.success(
        result.updated
          ? `Modèle « ${result.savedTitle} » mis à jour.`
          : `Modèle « ${result.savedTitle} » enregistré.`,
      );
    },
    onError: (e) => toast.error(e.message),
  });

  const deleteTask = useMutation({
    mutationFn: async () => {
      selfDeletingRef.current = true;
      await request(`/api/tasks/${taskId}`, { method: "DELETE" });
    },
    onSuccess: () => {
      setConfirmDeleteOpen(false);
      qc.setQueryData<{ statuses: unknown[]; tasks: { id: string }[] }>(["board", projectId], (old) =>
        old ? { ...old, tasks: old.tasks.filter((t) => t.id !== taskId) } : old,
      );
      qc.setQueriesData<{ tasks: { id: string }[] }>({ queryKey: ["project-tasks", projectId] }, (old) =>
        old ? { ...old, tasks: old.tasks.filter((t) => t.id !== taskId) } : old,
      );
      qc.setQueryData<{ tasks: { id: string }[] }>(["me-tasks"], (old) =>
        old ? { ...old, tasks: old.tasks.filter((t) => t.id !== taskId) } : old,
      );
      qc.removeQueries({ queryKey: taskKey });
      invalidate();
      toast.success("Tâche supprimée.");
      onClose();
    },
    onError: (e) => {
      selfDeletingRef.current = false;
      setConfirmDeleteOpen(false);
      toast.error(e.message);
    },
  });

  const [timeInput, setTimeInput] = useState("");
  const [timeDate, setTimeDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [timeComment, setTimeComment] = useState("");
  const [creatingEpic, setCreatingEpic] = useState(false);
  const [newEpicTitle, setNewEpicTitle] = useState("");
  const [creatingTag, setCreatingTag] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState(STATUS_COLORS[1] ?? "#3b82f6");

  const quickCreateEpic = useMutation({
    mutationFn: async (epicTitle: string) => {
      const res = (await request(`/api/projects/${projectId}/epics`, json("POST", { title: epicTitle }))) as {
        epic?: { id: string };
      };
      if (res.epic?.id) {
        await request(`/api/tasks/${taskId}`, json("PATCH", { epicId: res.epic.id }));
      }
    },
    onSuccess: () => {
      setNewEpicTitle("");
      setCreatingEpic(false);
      void qc.invalidateQueries({ queryKey: ["epics", projectId] });
      void qc.invalidateQueries({ queryKey: ["board-aux", projectId] });
      invalidate();
      toast.success("Epic créé et associé.");
    },
    onError: (e) => toast.error(e.message),
  });

  const quickCreateTag = useMutation({
    mutationFn: async ({ name, color }: { name: string; color: string }) => {
      const res = (await request(`/api/projects/${projectId}/tags`, json("POST", { name, color }))) as {
        tag?: { id: string };
      };
      if (res.tag?.id && data) {
        const nextIds = [...new Set([...data.tags.map((t) => t.id), res.tag.id])];
        await request(`/api/tasks/${taskId}/tags`, json("PUT", { tagIds: nextIds }));
      }
    },
    onSuccess: () => {
      setNewTagName("");
      setCreatingTag(false);
      void qc.invalidateQueries({ queryKey: ["task-aux", projectId] });
      void qc.invalidateQueries({ queryKey: ["board-aux", projectId] });
      invalidate();
      toast.success("Étiquette créée et associée.");
    },
    onError: (e) => toast.error(e.message),
  });

  const [comment, setComment] = useState("");
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const [titleValue, setTitleValue] = useState(data?.title ?? "");
  const [savedTitle, setSavedTitle] = useState(data?.title ?? "");
  const [titleFocused, setTitleFocused] = useState(false);
  const [description, setDescription] = useState(data?.description ?? "");
  const [savedDescription, setSavedDescription] = useState(data?.description ?? "");
  const [descFocused, setDescFocused] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [remoteConflict, setRemoteConflict] = useState<{ actorName: string } | null>(null);
  const [details, setDetails] = useState<Set<string>>(new Set());
  const descriptionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initializedTaskRef = useRef<string | null>(null);

  useEffect(() => {
    if (!data) return;
    if (initializedTaskRef.current !== data.id) {
      initializedTaskRef.current = data.id;
      setTitleValue(data.title);
      setSavedTitle(data.title);
      setDescription(data.description ?? "");
      setSavedDescription(data.description ?? "");
      setSaveState("saved");
      setRemoteConflict(null);
      return;
    }

    // Titre : synchronise si non focalisé et non modifié ; sinon affiche le bandeau non intrusif.
    if (data.title !== savedTitle) {
      const titleDirty = titleFocused || titleValue !== savedTitle;
      if (titleDirty) {
        setRemoteConflict({ actorName: lastRemoteActorRef.current || "un autre utilisateur" });
      } else {
        setTitleValue(data.title);
        setSavedTitle(data.title);
      }
    }

    // Description : ne jamais écraser l'éditeur Tiptap si focalisé ou dirty.
    const incoming = data.description ?? "";
    if (!sameMarkdown(incoming, savedDescription)) {
      const descDirty = descFocused || !sameMarkdown(description, savedDescription) || saveState !== "saved";
      if (descDirty) {
        setRemoteConflict({ actorName: lastRemoteActorRef.current || "un autre utilisateur" });
      } else {
        setDescription(incoming);
        setSavedDescription(incoming);
        setSaveState("saved");
        if (descriptionTimer.current) clearTimeout(descriptionTimer.current);
      }
    }
  }, [data, titleValue, savedTitle, titleFocused, description, savedDescription, descFocused, saveState]);

  useEffect(() => () => {
    if (descriptionTimer.current) clearTimeout(descriptionTimer.current);
  }, []);

  const commitDescription = async (markdown: string) => {
    if (descriptionTimer.current) clearTimeout(descriptionTimer.current);
    if (sameMarkdown(markdown, savedDescription)) {
      setSaveState("saved");
      return;
    }
    setSaveState("saving");
    const previous = qc.getQueryData<TaskDetail>(taskKey);
    qc.setQueryData<TaskDetail>(taskKey, (old) => (old ? { ...old, description: markdown } : old));
    try {
      await request(`/api/tasks/${taskId}`, json("PATCH", { description: markdown }));
      setSavedDescription(markdown);
      setSaveState("saved");
      invalidate();
    } catch (e) {
      if (previous) qc.setQueryData(taskKey, previous);
      toast.error(e instanceof Error ? e.message : "Enregistrement impossible");
      setSaveState("pending");
    }
  };
  const mention = useMemo(() => {
    const match = /(?:^|\s)@([^\s@]*)$/.exec(comment);
    if (!match || !aux) return [];
    const q = match[1].toLowerCase();
    return aux.users.filter((u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)).slice(0, 6);
  }, [comment, aux]);

  function insertMention(user: UserLite) {
    setComment((v) => v.replace(/(?:^|\s)@([^\s@]*)$/, (m) => `${m.startsWith(" ") ? " " : ""}@${user.name} `));
    commentRef.current?.focus();
  }

  if (isLoading || !data) {
    return (
      <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Chargement de la tâche">
        <button type="button" aria-label="Fermer le panneau" className="absolute inset-0 bg-black/50 backdrop-blur-[1px]" onClick={onClose} />
        <aside className="absolute inset-y-0 right-0 w-full max-w-2xl overflow-auto border-l border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
          Chargement…
        </aside>
      </div>
    );
  }

  const users = Array.isArray(aux?.users) ? aux.users : [];
  const tags = Array.isArray(aux?.tags) ? aux.tags : [];
  const milestones = Array.isArray(aux?.milestones) ? aux.milestones : [];
  const statuses = Array.isArray(aux?.board?.statuses) ? aux.board.statuses : [];
  const userNames = Object.fromEntries(users.map((u) => [u.id, u.name]));
  const statusNames = Object.fromEntries(statuses.map((s) => [s.id, s.name]));
  const milestoneNames = Object.fromEntries(milestones.map((m) => [m.id, m.title]));
  const toggleDetail = (id: string) => {
    setDetails((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const boardTasks = (Array.isArray(aux?.board?.tasks) ? aux.board.tasks : []).filter((t) => t.id !== taskId);
  const checklist = Array.isArray(data.checklist) ? data.checklist : [];
  const done = checklist.filter((i) => i.done).length;
  const progress = checklist.length ? Math.round((done / checklist.length) * 100) : 0;

  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label={`Tâche ${data.number}`}>
      <button type="button" aria-label="Fermer le panneau" className="absolute inset-0 bg-black/50 backdrop-blur-[1px]" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 w-full max-w-2xl overflow-y-auto border-l border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
              <span className="font-mono">#{data.number}</span>
              {data.parentId && <button type="button" className="underline" onClick={() => onNavigate(data.parentId!)}>← tâche parente</button>}
              {data.archivedAt && <span className="rounded bg-zinc-100 px-2 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">Archivée</span>}
              {data.completedAt && !data.archivedAt && <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">Terminée</span>}
              {data.isTemplate && <span className="rounded bg-violet-100 px-2 py-0.5 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">Modèle</span>}
              {!readOnly && (
                <>
                  <button
                    type="button"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate(!data.archivedAt)}
                    className="rounded px-2 py-0.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white"
                  >
                    {data.archivedAt ? "Restaurer" : "Archiver"}
                  </button>
                  {allowDelete && (
                    <button
                      type="button"
                      disabled={saveAsTemplate.isPending}
                      onClick={() => {
                        setTemplateName(data.title);
                        setTemplateConflict(null);
                        setSaveTemplateOpen(true);
                      }}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white"
                      title="Créer un modèle indépendant à partir de cette tâche (sans modifier cette tâche)"
                    >
                      <Bookmark size={12} />
                      Enregistrer comme modèle
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={duplicate.isPending}
                    onClick={() => duplicate.mutate()}
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white"
                  >
                    {duplicate.isPending ? <Loader2 size={12} className="animate-spin" /> : <Copy size={12} />} Dupliquer
                  </button>
                  {allowDelete && (
                    <button
                      type="button"
                      disabled={deleteTask.isPending}
                      onClick={() => setConfirmDeleteOpen(true)}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-zinc-500 hover:bg-red-50 hover:text-red-600 dark:text-zinc-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 size={12} /> Supprimer
                    </button>
                  )}
                </>
              )}
            </div>
            <Input
              aria-label="Titre de la tâche"
              disabled={readOnly}
              value={titleValue}
              onFocus={() => setTitleFocused(true)}
              onChange={(e) => setTitleValue(e.target.value)}
              onBlur={() => {
                setTitleFocused(false);
                const v = titleValue.trim();
                if (!v) {
                  setTitleValue(savedTitle);
                  return;
                }
                if (v !== savedTitle) {
                  setSavedTitle(v);
                  patch.mutate({ patch: { title: v } });
                }
              }}
              className="mt-1 w-full text-lg font-semibold"
            />
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="inline-flex h-8 w-8 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white">
            <X size={18} />
          </button>
        </div>

        {remoteConflict && (
          <div
            role="status"
            className="mb-4 flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <span>Cette tâche a été modifiée par {remoteConflict.actorName}.</span>
            <button
              type="button"
              onClick={() => {
                if (descriptionTimer.current) clearTimeout(descriptionTimer.current);
                setTitleValue(data.title);
                setSavedTitle(data.title);
                setDescription(data.description ?? "");
                setSavedDescription(data.description ?? "");
                setSaveState("saved");
                setRemoteConflict(null);
              }}
              className="shrink-0 font-medium underline hover:no-underline"
            >
              Recharger
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Statut">
            <Select aria-label="Statut" disabled={readOnly} value={data.statusId} onChange={(e) => patch.mutate({ patch: { statusId: e.target.value } })}>
              {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Priorité">
            <Select aria-label="Priorité" disabled={readOnly} value={data.priority} onChange={(e) => patch.mutate({ patch: { priority: e.target.value } })}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </Select>
          </Field>
          <Field label="Responsable">
            <Select aria-label="Responsable" disabled={readOnly} value={data.ownerId} onChange={(e) => patch.mutate({ patch: { ownerId: e.target.value } })}>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
          <Field label="Début">
            <Input aria-label="Date de début" type="date" disabled={readOnly} value={asDate(data.startDate)} onChange={(e) => patch.mutate({ patch: { startDate: toIso(e.target.value) } })} />
          </Field>
          <Field label="Échéance">
            <Input aria-label="Échéance" type="date" disabled={readOnly} value={asDate(data.dueDate)} onChange={(e) => patch.mutate({ patch: { dueDate: toIso(e.target.value) } })} />
          </Field>
          {data.project.epicsEnabled && (
            <Field label="Epic">
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Select aria-label="Epic" disabled={readOnly} value={data.epicId ?? ""} onChange={(e) => patch.mutate({ patch: { epicId: e.target.value || null } })} className="min-w-0 flex-1">
                    <option value="">Aucun</option>
                    <EpicOptions projectId={projectId} />
                  </Select>
                  {allowDelete && (
                    <button
                      type="button"
                      title="Créer un Epic"
                      aria-label="Créer un Epic"
                      onClick={() => setCreatingEpic((v) => !v)}
                      className="inline-flex h-9 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-200 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                    >
                      {creatingEpic ? <X size={14} /> : <Plus size={14} />}
                    </button>
                  )}
                </div>
                {creatingEpic && allowDelete && (
                  <div className="flex items-center gap-1">
                    <Input
                      autoFocus
                      value={newEpicTitle}
                      onChange={(e) => setNewEpicTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const t = newEpicTitle.trim();
                          if (t) quickCreateEpic.mutate(t);
                        }
                      }}
                      placeholder="Nom de l'Epic…"
                      aria-label="Nom du nouvel Epic"
                      className="h-7 min-w-0 flex-1 text-xs"
                    />
                    <button
                      type="button"
                      disabled={quickCreateEpic.isPending || !newEpicTitle.trim()}
                      onClick={() => {
                        const t = newEpicTitle.trim();
                        if (t) quickCreateEpic.mutate(t);
                      }}
                      aria-label="Valider le nouvel Epic"
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                    >
                      {quickCreateEpic.isPending ? <Loader2 size={12} className="animate-spin" /> : <Check size={13} />}
                    </button>
                  </div>
                )}
              </div>
            </Field>
          )}
          {data.project.milestonesEnabled && (
            <Field label="Jalon">
              <Select
                aria-label="Jalon"
                disabled={readOnly}
                value={data.milestoneId ?? ""}
                onChange={(e) => patch.mutate({ patch: { milestoneId: e.target.value || null } })}
              >
                <option value="">Aucun</option>
                {milestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title} ({new Date(m.dueDate).toLocaleDateString("fr-FR", { day: "2-digit", month: "short" })})
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>

        <Section title="Description">
          <RichTextEditor
            value={description}
            editable={!readOnly}
            onFocus={() => setDescFocused(true)}
            onBlur={() => setDescFocused(false)}
            onChange={(markdown) => {
              setDescription(markdown);
              if (descriptionTimer.current) clearTimeout(descriptionTimer.current);
              setSaveState(sameMarkdown(markdown, savedDescription) ? "saved" : "pending");
              if (!sameMarkdown(markdown, savedDescription)) {
                descriptionTimer.current = setTimeout(() => { void commitDescription(markdown); }, 2500);
              }
            }}
            onCommit={commitDescription}
          />
          <div className="mt-1 flex justify-end">
            <button
              type="button"
              disabled={saveState !== "pending" || readOnly}
              onClick={() => { void commitDescription(description); }}
              className="rounded-md border border-zinc-300 px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-100 disabled:border-transparent disabled:text-zinc-400 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:disabled:text-zinc-500"
            >
              {saveState === "saving" ? "Enregistrement…" : saveState === "pending" ? "Enregistrer" : "Enregistré"}
            </button>
          </div>
        </Section>

        <Section title={`Assignés (${data.assignees.length})`}>
          <div className="flex flex-wrap gap-2">
            {users.map((u) => {
              const checked = data.assignees.some((a) => a.user.id === u.id);
              return (
                <label key={u.id} className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${checked ? "border-zinc-900 bg-zinc-100 font-medium text-zinc-950 dark:border-zinc-200 dark:bg-white/10 dark:text-white" : "border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800/60"}`}>
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={checked}
                    onChange={() => {
                      const ids = checked ? data.assignees.filter((a) => a.user.id !== u.id).map((a) => a.user.id) : [...data.assignees.map((a) => a.user.id), u.id];
                      action.mutate({ kind: "assignees", userIds: ids });
                    }}
                  />
                  {u.name}
                </label>
              );
            })}
          </div>
        </Section>

        <Section title="Étiquettes">
          <div className="flex flex-wrap items-center gap-2">
            {tags.map((t) => {
              const checked = data.tags.some((x) => x.id === t.id);
              return (
                <label key={t.id} className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${checked ? "border-zinc-400 bg-zinc-50 dark:border-zinc-500 dark:bg-zinc-800/60" : "border-zinc-200 dark:border-zinc-700"}`}>
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={checked}
                    onChange={() => {
                      const ids = checked ? data.tags.filter((x) => x.id !== t.id).map((x) => x.id) : [...data.tags.map((x) => x.id), t.id];
                      action.mutate({ kind: "tags", tagIds: ids });
                    }}
                  />
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.color }} />
                  {t.name}
                </label>
              );
            })}
            {!tags.length && !creatingTag && <span className="text-xs text-zinc-500">Aucune étiquette configurée.</span>}
            {allowDelete && (
              <button
                type="button"
                onClick={() => setCreatingTag((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-zinc-300 px-2.5 py-1 text-xs text-zinc-500 hover:border-zinc-500 hover:text-zinc-900 dark:border-zinc-700 dark:text-zinc-400 dark:hover:border-zinc-500 dark:hover:text-zinc-100"
              >
                {creatingTag ? <X size={12} /> : <Plus size={12} />} {creatingTag ? "Annuler" : "Nouvelle étiquette"}
              </button>
            )}
          </div>
          {creatingTag && allowDelete && (
            <form
              className="mt-2.5 flex flex-wrap items-center gap-2 rounded-md border border-zinc-200 bg-zinc-50/70 p-2 dark:border-zinc-800 dark:bg-zinc-800/40"
              onSubmit={(e) => {
                e.preventDefault();
                const name = newTagName.trim();
                if (!name) return;
                quickCreateTag.mutate({ name, color: newTagColor });
              }}
            >
              <Input
                autoFocus
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                placeholder="Nom de l'étiquette…"
                aria-label="Nom de la nouvelle étiquette"
                maxLength={40}
                className="h-8 min-w-36 flex-1 text-xs"
              />
              <div className="flex items-center gap-1" role="radiogroup" aria-label="Couleur de l'étiquette">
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
              <button
                type="submit"
                disabled={quickCreateTag.isPending || !newTagName.trim()}
                className="inline-flex h-8 items-center gap-1 rounded-md bg-zinc-900 px-2.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
              >
                {quickCreateTag.isPending ? <Loader2 size={12} className="animate-spin" /> : <Check size={13} />} Ajouter
              </button>
            </form>
          )}
        </Section>

        <Section title={`Checklist (${done}/${data.checklist.length})`}>
          <div className="mb-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div className="h-full bg-zinc-900 transition-all dark:bg-zinc-100" style={{ width: `${progress}%` }} />
          </div>
          {data.checklist.map((item) => (
            <div key={item.id} className="flex items-center gap-2 border-b border-zinc-100 py-1.5 dark:border-zinc-800">
              <input
                type="checkbox"
                disabled={readOnly}
                checked={item.done}
                aria-label={item.label}
                onChange={(e) => action.mutate({ kind: "checklist-update", itemId: item.id, done: e.target.checked })}
              />
              <span className={`flex-1 ${item.done ? "text-zinc-400 line-through" : ""}`}>{item.label}</span>
              {!readOnly && (
                <button type="button" aria-label={`Supprimer ${item.label}`} className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800" onClick={() => action.mutate({ kind: "checklist-delete", itemId: item.id })}>
                  <X size={14} />
                </button>
              )}
            </div>
          ))}
          {!readOnly && (
            <AddLine
              placeholder="Ajouter un élément de checklist"
              onAdd={(label) => action.mutate({ kind: "checklist-add", label })}
            />
          )}
        </Section>

        <Section title={`Sous-tâches (${data.subtasks.length})`}>
          {data.subtasks.map((s) => (
            <button key={s.id} type="button" onClick={() => onNavigate(s.id)} className="block w-full border-b border-zinc-100 py-1.5 text-left hover:text-zinc-950 hover:underline dark:border-zinc-800 dark:hover:text-white">
              <span className="font-mono text-xs text-zinc-500">#{s.number}</span> {s.title}
            </button>
          ))}
          {!readOnly && <AddLine placeholder="Ajouter une sous-tâche" onAdd={(title) => action.mutate({ kind: "subtask", title })} />}
        </Section>

        {data.project.depsEnabled && (
          <Section title="Dépendances">
            {data.blocking.length > 0 && (
              <div className="mb-2">
                <p className="text-xs font-medium text-zinc-500">Bloque</p>
                {data.blocking.map((e, i) => (
                  <div key={`b-${i}`} className="flex items-center gap-2 py-1 text-sm">
                    <button type="button" className="underline" onClick={() => onNavigate(e.blocked.id)}>#{e.blocked.number} {e.blocked.title}</button>
                    {!readOnly && <button type="button" aria-label="Retirer la dépendance" className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800" onClick={() => action.mutate({ kind: "dependency-remove", blockerId: data.id, blockedId: e.blocked.id })}><X size={13} /></button>}
                  </div>
                ))}
              </div>
            )}
            {data.blockedBy.length > 0 && (
              <div className="mb-2">
                <p className="text-xs font-medium text-zinc-500">Bloqué par</p>
                {data.blockedBy.map((e, i) => (
                  <div key={`p-${i}`} className="flex items-center gap-2 py-1 text-sm">
                    <button type="button" className="underline" onClick={() => onNavigate(e.blocker.id)}>#{e.blocker.number} {e.blocker.title}</button>
                    {!readOnly && <button type="button" aria-label="Retirer la dépendance" className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800" onClick={() => action.mutate({ kind: "dependency-remove", blockerId: e.blocker.id, blockedId: data.id })}><X size={13} /></button>}
                  </div>
                ))}
              </div>
            )}
            {data.blocking.length === 0 && data.blockedBy.length === 0 && readOnly && (
              <p className="text-xs text-zinc-400">Aucune dépendance.</p>
            )}
            {!readOnly && (
              <DependencyAdder
                currentTaskId={data.id}
                tasks={boardTasks}
                onAdd={(blockerId, blockedId) => action.mutate({ kind: "dependency-add", blockerId, blockedId })}
              />
            )}
          </Section>
        )}

        {data.project.timeEnabled && (() => {
          const entries = data.timeEntries ?? [];
          const loggedMin = entries.reduce((sum, e) => sum + e.minutes, 0);
          const stats = timeProgress(loggedMin, data.estimateMin);
          return (
            <Section title="Suivi du temps">
              <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50/50 p-3 dark:border-zinc-800 dark:bg-zinc-800/30">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                    <Clock size={14} className="text-zinc-400" />
                    <span>Estimation</span>
                    <Input
                      aria-label="Estimation initiale"
                      disabled={readOnly}
                      defaultValue={data.estimateMin ? formatDuration(data.estimateMin) : ""}
                      key={`est-${data.id}-${data.estimateMin ?? "none"}`}
                      placeholder="Ex. 2h30"
                      className="h-8 w-28 text-xs"
                      onBlur={(e) => {
                        const raw = e.currentTarget.value.trim();
                        if (!raw) {
                          if (data.estimateMin !== null) patch.mutate({ patch: { estimateMin: null } });
                          return;
                        }
                        const mins = parseDurationMinutes(raw);
                        if (!mins) {
                          toast.error("Durée d'estimation invalide (ex. 2h30 ou 45m).");
                          return;
                        }
                        if (mins !== data.estimateMin) patch.mutate({ patch: { estimateMin: mins } });
                      }}
                    />
                  </label>
                  <div className="ml-auto flex items-center gap-2 text-xs">
                    <span className="font-mono font-medium tabular-nums text-zinc-700 dark:text-zinc-200">
                      Réalisé : {formatDuration(loggedMin)}
                    </span>
                    {data.estimateMin && (
                      <span className="font-mono tabular-nums text-zinc-500">
                        / {formatDuration(data.estimateMin)}
                      </span>
                    )}
                    {stats.overrun && stats.remaining !== null && (
                      <span className="rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-950 dark:text-red-300">
                        Dépassement +{formatDuration(Math.abs(stats.remaining))}
                      </span>
                    )}
                  </div>
                </div>

                {data.estimateMin && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700">
                    <div
                      className={stats.overrun ? "h-full bg-red-500 transition-all" : "h-full bg-zinc-900 transition-all dark:bg-zinc-100"}
                      style={{ width: `${stats.percent}%` }}
                    />
                  </div>
                )}

                {!readOnly && (
                  <form
                    className="flex flex-wrap items-center gap-2 border-t border-zinc-200 pt-2.5 dark:border-zinc-800"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!timeInput.trim()) return;
                      addTime.mutate(
                        { duration: timeInput.trim(), date: timeDate, comment: timeComment.trim() || undefined },
                        { onSuccess: () => { setTimeInput(""); setTimeComment(""); } },
                      );
                    }}
                  >
                    <Input
                      value={timeInput}
                      onChange={(e) => setTimeInput(e.target.value)}
                      placeholder="Durée (ex. 1h30)"
                      aria-label="Durée passée"
                      className="h-8 w-28 text-xs"
                    />
                    <Input
                      type="date"
                      value={timeDate}
                      onChange={(e) => setTimeDate(e.target.value)}
                      aria-label="Date du temps passé"
                      className="h-8 w-36 text-xs"
                    />
                    <Input
                      value={timeComment}
                      onChange={(e) => setTimeComment(e.target.value)}
                      placeholder="Commentaire (facultatif)"
                      aria-label="Commentaire temps passé"
                      className="h-8 min-w-36 flex-1 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={addTime.isPending || !timeInput.trim()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-900 px-3 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                    >
                      {addTime.isPending && <Loader2 size={12} className="animate-spin" />}
                      Ajouter
                    </button>
                  </form>
                )}

                {entries.length > 0 && (
                  <ul className="divide-y divide-zinc-200/70 border-t border-zinc-200 pt-1 text-xs dark:divide-zinc-800 dark:border-zinc-800">
                    {entries.map((entry) => (
                      <li key={entry.id} className="flex items-center gap-2 py-1.5">
                        <span className="font-mono font-medium tabular-nums text-zinc-800 dark:text-zinc-200">{formatDuration(entry.minutes)}</span>
                        <span className="text-zinc-500">{entry.user.name}</span>
                        <span className="font-mono text-[11px] tabular-nums text-zinc-400">{asDate(entry.date)}</span>
                        {entry.comment && <span className="min-w-0 flex-1 truncate text-zinc-600 dark:text-zinc-300">— {entry.comment}</span>}
                        {!readOnly && (canManage || entry.userId === currentUserId) && (
                          <button
                            type="button"
                            aria-label="Supprimer cette saisie de temps"
                            disabled={deleteTime.isPending}
                            onClick={() => deleteTime.mutate(entry.id)}
                            className="ml-auto rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Section>
          );
        })()}

        {data.project.fieldsEnabled && (data.project.fields?.length ?? 0) > 0 && (
          <Section title="Champs personnalisés">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {data.project.fields!.map((field) => {
                const row = data.fieldValues?.find((v) => v.fieldId === field.id);
                const val = extractFieldValue(field.type, row);
                return (
                  <Field key={field.id} label={field.name}>
                    {field.type === "TEXT" && (
                      <Input
                        aria-label={field.name}
                        disabled={readOnly}
                        defaultValue={typeof val === "string" ? val : ""}
                        key={`cf-${field.id}-${String(val ?? "")}`}
                        onBlur={(e) => {
                          const v = e.currentTarget.value.trim();
                          if (v !== (val ?? "")) setFieldValue.mutate({ fieldId: field.id, value: v || null });
                        }}
                      />
                    )}
                    {field.type === "NUMBER" && (
                      <Input
                        type="number"
                        step="any"
                        aria-label={field.name}
                        disabled={readOnly}
                        defaultValue={typeof val === "number" ? String(val) : ""}
                        key={`cf-${field.id}-${String(val ?? "")}`}
                        onBlur={(e) => {
                          const v = e.currentTarget.value.trim();
                          if (v === "") {
                            if (val !== null) setFieldValue.mutate({ fieldId: field.id, value: null });
                          } else if (Number(v) !== val) {
                            setFieldValue.mutate({ fieldId: field.id, value: Number(v) });
                          }
                        }}
                      />
                    )}
                    {field.type === "DATE" && (
                      <Input
                        type="date"
                        aria-label={field.name}
                        disabled={readOnly}
                        value={typeof val === "string" ? val : ""}
                        onChange={(e) => setFieldValue.mutate({ fieldId: field.id, value: e.target.value || null })}
                      />
                    )}
                    {field.type === "SELECT" && (
                      <Select
                        aria-label={field.name}
                        disabled={readOnly}
                        value={typeof val === "string" ? val : ""}
                        onChange={(e) => setFieldValue.mutate({ fieldId: field.id, value: e.target.value || null })}
                      >
                        <option value="">—</option>
                        {field.options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                      </Select>
                    )}
                    {field.type === "BOOLEAN" && (
                      <div className="flex h-9 items-center gap-2">
                        <Switch
                          checked={val === true}
                          disabled={readOnly}
                          aria-label={field.name}
                          onClick={() => setFieldValue.mutate({ fieldId: field.id, value: !(val === true) })}
                        />
                        <span className="text-xs text-zinc-600 dark:text-zinc-300">{val === true ? "Oui" : "Non"}</span>
                      </div>
                    )}
                    {field.type === "USER" && (
                      <Select
                        aria-label={field.name}
                        disabled={readOnly}
                        value={typeof val === "string" ? val : ""}
                        onChange={(e) => setFieldValue.mutate({ fieldId: field.id, value: e.target.value || null })}
                      >
                        <option value="">Aucun</option>
                        {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </Select>
                    )}
                  </Field>
                );
              })}
            </div>
          </Section>
        )}

        <Section title={`Pièces jointes (${data.attachments.length})`}>
          {!readOnly ? (
            <label
              className="mb-2 block cursor-pointer rounded-md border border-dashed border-zinc-300 p-4 text-center text-xs text-zinc-500 transition-colors hover:border-zinc-400 hover:bg-zinc-50/70 focus-within:border-zinc-500 focus-within:ring-2 focus-within:ring-zinc-400/30 dark:border-zinc-700 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:bg-zinc-800/40"
              onDragOver={(e) => { e.preventDefault(); }}
              onDrop={(e) => {
                e.preventDefault();
                for (const file of Array.from(e.dataTransfer.files)) upload.mutate(file);
              }}
            >
              <Paperclip size={16} className="mx-auto mb-1 text-zinc-400" />
              <span>Glissez vos fichiers ici ou cliquez pour parcourir (10 Mo max)</span>
              <input
                type="file"
                multiple
                aria-label="Ajouter une pièce jointe"
                className="sr-only"
                onChange={(e) => {
                  for (const file of Array.from(e.currentTarget.files ?? [])) upload.mutate(file);
                  e.currentTarget.value = "";
                }}
              />
            </label>
          ) : (
            data.attachments.length === 0 && <p className="text-xs text-zinc-400">Aucune pièce jointe.</p>
          )}
          {upload.isPending && <p className="text-xs text-zinc-500">Envoi en cours…</p>}
          <div className="grid grid-cols-3 gap-2">
            {data.attachments.map((a) => (
              <div key={a.id} className="relative rounded border border-zinc-200 p-2 text-xs hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800">
                <a href={`/api/attachments/${a.id}${a.mimeType.startsWith("image/") || a.mimeType === "application/pdf" ? "?inline=1" : ""}`} target="_blank" rel="noreferrer" className="block">
                  {a.mimeType.startsWith("image/") || a.mimeType === "application/pdf" ? (
                    <img src={`/api/attachments/${a.id}?inline=1`} alt={a.fileName} className="mb-1 h-16 w-full object-cover" />
                  ) : <Paperclip size={14} className="mb-1" />}
                  <span className="block truncate">{a.fileName}</span>
                  <span className="text-zinc-500">{Math.ceil(a.size / 1024)} Ko</span>
                </a>
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`Supprimer ${a.fileName}`}
                    disabled={removeAttachment.isPending}
                    onClick={() => { if (window.confirm(`Supprimer « ${a.fileName} » ?`)) removeAttachment.mutate(a.id); }}
                    className="absolute right-1 top-1 inline-flex h-6 w-6 items-center justify-center rounded-md bg-white/80 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:bg-zinc-900/80 dark:hover:bg-red-950"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </Section>

        <Section title="Commentaires">
          {!readOnly && (
            <div className="relative">
              <Textarea
                ref={commentRef}
                aria-label="Nouveau commentaire"
                value={comment}
                placeholder="Écrivez un commentaire, @ pour mentionner"
                onChange={(e) => setComment(e.target.value)}
                rows={3}
              />
              {mention.length > 0 && (
                <ul className="absolute left-0 top-full z-10 mt-1 w-full rounded border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-800">
                  {mention.map((u) => (
                    <li key={u.id}>
                      <button type="button" className="block w-full rounded px-2 py-1 text-left hover:bg-zinc-100 dark:hover:bg-zinc-700" onClick={() => insertMention(u)}>
                        @{u.name} <span className="text-xs text-zinc-500">{u.email}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                disabled={!comment.trim() || action.isPending}
                onClick={() => {
                  action.mutate({ kind: "comment", body: comment.trim() });
                  setComment("");
                }}
              >
                {action.isPending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Commenter
              </button>
            </div>
          )}
          <ul className="mt-3 space-y-2">
            {data.comments.map((c) => (
              <li key={c.id} className="rounded border border-zinc-200 p-2 dark:border-zinc-700">
                <p className="text-xs text-zinc-500">{c.author.name} · {new Date(c.createdAt).toLocaleString("fr-FR")}</p>
                <p className="whitespace-pre-wrap">{c.body}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Historique d’activité">
          <ul className="space-y-1 text-xs">
            {data.activities.map((a) => {
              const isDescription = a.field === "description";
              const opened = details.has(a.id);
              return (
                <li key={a.id} className="border-b border-zinc-100 py-1.5 dark:border-zinc-800">
                  <div className="flex flex-wrap gap-x-2 gap-y-1">
                    <span className="w-32 shrink-0 text-zinc-500">{new Date(a.createdAt).toLocaleString("fr-FR")}</span>
                    <span className="flex-1 text-zinc-700 dark:text-zinc-200">
                      {formatActivity({ field: a.field, oldValue: a.oldValue, newValue: a.newValue, actor: a.actor }, { users: userNames, statuses: statusNames, milestones: milestoneNames })}
                    </span>
                    {isDescription && (
                      <button
                        type="button"
                        aria-expanded={opened}
                        onClick={() => toggleDetail(a.id)}
                        className="px-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                      >
                        {opened ? "Masquer le détail" : "Voir le détail"}
                      </button>
                    )}
                  </div>
                  {isDescription && opened && (
                    <div className="mt-1 grid gap-1 pl-32 text-[11px]">
                      <span className="text-zinc-500">Avant</span>
                      <pre className="max-h-24 overflow-auto whitespace-pre-wrap rounded bg-zinc-50 p-2 dark:bg-zinc-800">{activityDetailValue(a.oldValue)}</pre>
                      <span className="text-zinc-500">Après</span>
                      <pre className="max-h-24 overflow-auto whitespace-pre-wrap rounded bg-zinc-50 p-2 dark:bg-zinc-800">{activityDetailValue(a.newValue)}</pre>
                    </div>
                  )}
                </li>
              );
            })}
            {!data.activities.length && <li className="text-zinc-500">Aucune activité.</li>}
          </ul>
        </Section>
      </aside>

      {saveTemplateOpen && (() => {
        const normalizedInput = templateName.trim().replace(/\s+/g, " ").toLowerCase();
        const liveMatch = normalizedInput
          ? projectTemplates.find((t) => t.title.trim().replace(/\s+/g, " ").toLowerCase() === normalizedInput) ?? null
          : null;
        const activeConflict = liveMatch ?? (
          templateConflict && templateConflict.title.trim().replace(/\s+/g, " ").toLowerCase() === normalizedInput
            ? templateConflict
            : null
        );
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Enregistrer comme modèle"
          >
            <button
              type="button"
              aria-label="Fermer"
              className="absolute inset-0 cursor-default"
              onClick={() => !saveAsTemplate.isPending && setSaveTemplateOpen(false)}
            />
            <form
              className="relative w-full max-w-md space-y-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = templateName.trim();
                if (!trimmed || saveAsTemplate.isPending) return;
                if (activeConflict) {
                  saveAsTemplate.mutate({ title: trimmed, overwriteTemplateId: activeConflict.id });
                } else {
                  saveAsTemplate.mutate({ title: trimmed });
                }
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
                  <Bookmark size={16} className="shrink-0 text-zinc-500" />
                  <h2 className="text-base font-semibold">Enregistrer comme modèle</h2>
                </div>
                <button
                  type="button"
                  disabled={saveAsTemplate.isPending}
                  onClick={() => setSaveTemplateOpen(false)}
                  aria-label="Fermer"
                  className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  <X size={16} />
                </button>
              </div>

              <label className="block space-y-1 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                <span>Nom du modèle</span>
                <Input
                  ref={templateNameRef}
                  autoFocus
                  value={templateName}
                  disabled={saveAsTemplate.isPending}
                  onChange={(e) => {
                    setTemplateName(e.target.value);
                    setTemplateConflict(null);
                  }}
                  placeholder="Ex. Arrivée collaborateur — [Nom Prénom]"
                  maxLength={300}
                />
              </label>

              <p className="rounded-md bg-zinc-50 px-3 py-2 text-[11px] leading-relaxed text-zinc-500 dark:bg-zinc-800/60 dark:text-zinc-400">
                Seront copiés dans un modèle indépendant : description, priorité, étiquettes, estimation, checklist (réinitialisée) et sous-tâches. La tâche actuelle reste inchangée.
              </p>

              {activeConflict && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="space-y-1">
                      <p className="font-medium">
                        Un modèle nommé « {activeConflict.title} » existe déjà dans ce projet.
                      </p>
                      <p className="text-[11px] opacity-90">
                        Vous pouvez remplacer le modèle existant avec le contenu de cette tâche ou modifier le nom ci-dessus.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={saveAsTemplate.isPending}
                  onClick={() => setSaveTemplateOpen(false)}
                  className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Annuler
                </button>
                {activeConflict && (
                  <button
                    type="button"
                    disabled={saveAsTemplate.isPending}
                    onClick={() => {
                      templateNameRef.current?.focus();
                      templateNameRef.current?.select();
                    }}
                    className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    Modifier le nom
                  </button>
                )}
                <button
                  type="submit"
                  disabled={!templateName.trim() || saveAsTemplate.isPending}
                  className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                >
                  {saveAsTemplate.isPending && <Loader2 size={13} className="animate-spin" />}
                  {activeConflict
                    ? (saveAsTemplate.isPending ? "Mise à jour…" : "Remplacer le modèle existant")
                    : (saveAsTemplate.isPending ? "Enregistrement…" : "Enregistrer le modèle")}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {confirmDeleteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmer la suppression de la tâche"
        >
          <button
            type="button"
            aria-label="Annuler la suppression"
            className="absolute inset-0 cursor-default"
            onClick={() => !deleteTask.isPending && setConfirmDeleteOpen(false)}
          />
          <div className="relative w-full max-w-md space-y-4 rounded-xl border border-red-200 bg-white p-5 shadow-2xl dark:border-red-900/50 dark:bg-zinc-900">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
                <AlertTriangle size={17} className="shrink-0 text-red-500" />
                <h2 className="text-base font-semibold">Supprimer la tâche #{data.number} ?</h2>
              </div>
              <button
                type="button"
                disabled={deleteTask.isPending}
                onClick={() => setConfirmDeleteOpen(false)}
                aria-label="Fermer"
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-sm text-zinc-700 dark:text-zinc-300">
              Vous êtes sur le point de supprimer définitivement <strong className="font-semibold text-zinc-900 dark:text-white">« {data.title} »</strong>. Cette action est irréversible.
            </p>
            {(data.subtasks.length > 0 || data.attachments.length > 0) && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                <p className="font-medium">Éléments associés à cette tâche :</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {data.subtasks.length > 0 && (
                    <li>{data.subtasks.length} sous-tâche(s) (elles seront détachées de cette tâche parente)</li>
                  )}
                  {data.attachments.length > 0 && (
                    <li>{data.attachments.length} pièce(s) jointe(s) (supprimées définitivement du serveur)</li>
                  )}
                </ul>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleteTask.isPending}
                onClick={() => setConfirmDeleteOpen(false)}
                className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deleteTask.isPending}
                onClick={() => deleteTask.mutate()}
                className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:bg-zinc-200 disabled:text-zinc-400 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500"
              >
                {deleteTask.isPending ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                {deleteTask.isPending ? "Suppression…" : "Supprimer définitivement"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-zinc-500">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-2 border-b border-zinc-200 pb-1 text-sm font-semibold text-zinc-700 dark:border-zinc-800 dark:text-zinc-200">{title}</h3>
      {children}
    </section>
  );
}

function AddLine({ placeholder, onAdd }: { placeholder: string; onAdd: (value: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="mt-2 flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const v = value.trim();
        if (!v) return;
        onAdd(v);
        setValue("");
      }}
    >
      <Input aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => setValue(e.target.value)} className="w-full min-w-0 flex-1" />
      <button type="submit" aria-label="Ajouter" className="inline-flex h-9 shrink-0 items-center justify-center rounded-md border border-zinc-300 px-2.5 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"><Check size={16} /></button>
    </form>
  );
}

function EpicOptions({ projectId }: { projectId: string }) {
  const { data } = useQuery({
    queryKey: ["epics", projectId],
    queryFn: async () => {
      const res = await request(`/api/projects/${projectId}/epics`);
      return Array.isArray(res.epics) ? (res.epics as { id: string; title: string }[]) : [];
    },
  });
  const list = Array.isArray(data) ? data : [];
  return <>{list.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</>;
}

function DependencyAdder({
  currentTaskId,
  tasks,
  onAdd,
}: {
  currentTaskId: string;
  tasks: BoardData["tasks"];
  onAdd: (blockerId: string, blockedId: string) => void;
}) {
  const [direction, setDirection] = useState<"blocked_by" | "blocks">("blocked_by");
  const [targetId, setTargetId] = useState("");
  const otherTasks = tasks.filter((t) => t.id !== currentTaskId);

  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2 sm:flex-nowrap"
      onSubmit={(e) => {
        e.preventDefault();
        if (!targetId) return;
        if (direction === "blocked_by") onAdd(targetId, currentTaskId);
        else onAdd(currentTaskId, targetId);
        setTargetId("");
      }}
    >
      <Select
        aria-label="Type de dépendance"
        value={direction}
        onChange={(e) => setDirection(e.target.value as "blocked_by" | "blocks")}
        className="w-auto shrink-0"
      >
        <option value="blocked_by">Est bloqué par</option>
        <option value="blocks">Bloque</option>
      </Select>
      <Select
        aria-label="Tâche liée"
        value={targetId}
        onChange={(e) => setTargetId(e.target.value)}
        className="min-w-0 flex-1"
      >
        <option value="">Choisir une tâche…</option>
        {otherTasks.map((t) => (
          <option key={t.id} value={t.id}>#{t.number} {t.title}</option>
        ))}
      </Select>
      <button
        type="submit"
        disabled={!targetId}
        className="h-9 shrink-0 rounded-md border border-zinc-300 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
      >
        Ajouter
      </button>
    </form>
  );
}
