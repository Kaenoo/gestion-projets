"use client";

import { useEffect, useState } from "react";
import { Bookmark, CheckSquare, ListTree, Plus, Trash2, X } from "lucide-react";
import RichTextEditor from "@/components/tasks/RichTextEditor";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/ToastProvider";
import { formatDuration, parseDurationMinutes } from "@/lib/duration";
import { PRIORITY_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";

export type TaskTemplateItem = {
  id: string;
  number: number;
  title: string;
  description: string;
  priority: string;
  statusId: string;
  estimateMin: number | null;
  status?: { id: string; name: string; color: string };
  tags: { id: string; name: string; color: string }[];
  checklist: { id: string; label: string; rank: string }[];
  subtasks: { id: string; title: string }[];
  _count: { checklist: number; subtasks: number };
};

type StatusLite = { id: string; name: string; color: string; category: string };
type TagLite = { id: string; name: string; color: string };

const PRIORITIES = ["NONE", "LOW", "NORMAL", "HIGH", "URGENT"] as const;

export function TaskTemplateModal({
  projectId,
  template,
  statuses,
  tags,
  timeEnabled,
  onSaved,
  onClose,
}: {
  projectId: string;
  template: TaskTemplateItem | null;
  statuses: StatusLite[];
  tags: TagLite[];
  timeEnabled: boolean;
  onSaved: (saved: TaskTemplateItem) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const isEdit = Boolean(template);
  const defaultStatus =
    statuses.find((s) => s.category !== "COMPLETED" && s.category !== "CANCELED")?.id ??
    statuses[0]?.id ??
    "";

  const [title, setTitle] = useState(template?.title ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [priority, setPriority] = useState(template?.priority ?? "NONE");
  const [statusId, setStatusId] = useState(template?.statusId ?? defaultStatus);
  const [estimateText, setEstimateText] = useState(
    template?.estimateMin ? formatDuration(template.estimateMin) : "",
  );
  const [estimateError, setEstimateError] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>(
    template?.tags.map((t) => t.id) ?? [],
  );
  const [checklist, setChecklist] = useState<string[]>(
    template?.checklist.map((c) => c.label) ?? [],
  );
  const [newCheckItem, setNewCheckItem] = useState("");
  const [subtasks, setSubtasks] = useState<string[]>(
    template?.subtasks.map((s) => s.title) ?? [],
  );
  const [newSubtask, setNewSubtask] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggleTag = (tagId: string) => {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
  };

  const addChecklistItem = () => {
    const v = newCheckItem.trim();
    if (!v) return;
    setChecklist((prev) => [...prev, v]);
    setNewCheckItem("");
  };

  const addSubtaskItem = () => {
    const v = newSubtask.trim();
    if (!v) return;
    setSubtasks((prev) => [...prev, v]);
    setNewSubtask("");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setEstimateError("");

    let estimateMin: number | null = null;
    if (timeEnabled && estimateText.trim()) {
      const parsed = parseDurationMinutes(estimateText);
      if (!parsed) {
        setEstimateError("Format invalide (ex. 1h30, 45min, 2h).");
        return;
      }
      estimateMin = parsed;
    }

    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        title: title.trim(),
        description,
        priority,
        statusId: statusId || undefined,
        tagIds: selectedTags,
        checklist,
        subtasks,
      };
      if (timeEnabled) payload.estimateMin = estimateMin;

      const url = isEdit
        ? `/api/projects/${projectId}/task-templates/${template!.id}`
        : `/api/projects/${projectId}/task-templates`;
      const r = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify(payload),
      });
      const json = (await r.json().catch(() => ({}))) as { template?: TaskTemplateItem; error?: string };
      if (!r.ok || !json.template) throw new Error(json.error || "Enregistrement impossible");
      onSaved(json.template);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? "Modifier le modèle de tâche" : "Nouveau modèle de tâche"}
    >
      <button type="button" aria-label="Fermer" onClick={onClose} className="fixed inset-0 cursor-default" />
      <form
        onSubmit={submit}
        className="relative z-10 flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <header className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <Bookmark size={15} className="text-zinc-600 dark:text-zinc-400" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {isEdit ? "Modifier le modèle de tâche" : "Nouveau modèle de tâche"}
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
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">Titre du modèle</span>
            <Input
              autoFocus
              required
              maxLength={300}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. Déploiement en production, Onboarding collaborateur…"
              className="w-full"
            />
          </label>

          <div className={cn("grid gap-3", timeEnabled ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">Priorité par défaut</span>
              <Select value={priority} onChange={(e) => setPriority(e.target.value)} className="w-full">
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>
                ))}
              </Select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">Statut par défaut</span>
              <Select value={statusId} onChange={(e) => setStatusId(e.target.value)} className="w-full">
                {statuses.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </Select>
            </label>

            {timeEnabled && (
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">Estimation (facultative)</span>
                <Input
                  value={estimateText}
                  onChange={(e) => { setEstimateText(e.target.value); setEstimateError(""); }}
                  placeholder="Ex. 2h30 ou 45min"
                  className="w-full"
                />
                {estimateError && <span className="block text-[11px] text-red-600 dark:text-red-400">{estimateError}</span>}
              </label>
            )}
          </div>

          <div className="space-y-1 text-xs">
            <span className="block font-medium text-zinc-700 dark:text-zinc-300">Description riche (Markdown)</span>
            <RichTextEditor
              value={description}
              editable
              placeholder="Instructions types, critères d’acceptation, liens utiles…"
              onChange={setDescription}
            />
          </div>

          {tags.length > 0 && (
            <div className="space-y-1.5 text-xs">
              <span className="block font-medium text-zinc-700 dark:text-zinc-300">Étiquettes</span>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => {
                  const active = selectedTags.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleTag(t.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                        active
                          ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                          : "border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800",
                      )}
                    >
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.color }} />
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Checklist */}
          <div className="space-y-2 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
              <CheckSquare size={13} className="text-zinc-500" />
              Checklist ({checklist.length})
            </span>
            {checklist.length > 0 && (
              <ul className="space-y-1">
                {checklist.map((item, idx) => (
                  <li key={`${idx}-${item}`} className="flex items-center justify-between gap-2 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-800/50">
                    <span className="truncate text-zinc-700 dark:text-zinc-200">{item}</span>
                    <button
                      type="button"
                      aria-label={`Retirer ${item}`}
                      onClick={() => setChecklist((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-zinc-400 hover:text-red-600 dark:hover:text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center gap-2">
              <Input
                value={newCheckItem}
                onChange={(e) => setNewCheckItem(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addChecklistItem();
                  }
                }}
                placeholder="Ajouter un élément de checklist…"
                aria-label="Nouvel élément de checklist"
                className="flex-1 text-xs"
              />
              <Button type="button" variant="outline" size="sm" onClick={addChecklistItem} disabled={!newCheckItem.trim()}>
                <Plus size={13} /> Ajouter
              </Button>
            </div>
          </div>

          {/* Sous-tâches */}
          <div className="space-y-2 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
              <ListTree size={13} className="text-zinc-500" />
              Sous-tâches ({subtasks.length})
            </span>
            {subtasks.length > 0 && (
              <ul className="space-y-1">
                {subtasks.map((sub, idx) => (
                  <li key={`${idx}-${sub}`} className="flex items-center justify-between gap-2 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-800/50">
                    <span className="truncate text-zinc-700 dark:text-zinc-200">{sub}</span>
                    <button
                      type="button"
                      aria-label={`Retirer la sous-tâche ${sub}`}
                      onClick={() => setSubtasks((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-zinc-400 hover:text-red-600 dark:hover:text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center gap-2">
              <Input
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addSubtaskItem();
                  }
                }}
                placeholder="Titre d’une sous-tâche à créer automatiquement…"
                aria-label="Nouvelle sous-tâche du modèle"
                className="flex-1 text-xs"
              />
              <Button type="button" variant="outline" size="sm" onClick={addSubtaskItem} disabled={!newSubtask.trim()}>
                <Plus size={13} /> Ajouter
              </Button>
            </div>
          </div>
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" size="sm" loading={busy} disabled={!title.trim()}>
            {busy ? "Enregistrement…" : isEdit ? "Enregistrer le modèle" : "Créer le modèle"}
          </Button>
        </footer>
      </form>
    </div>
  );
}
