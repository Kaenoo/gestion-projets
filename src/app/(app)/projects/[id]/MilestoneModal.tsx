"use client";

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Circle, Diamond, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/ToastProvider";
import { STATUS_COLORS } from "@/lib/settings-labels";
import { cn } from "@/lib/utils";

export type MilestoneItem = {
  id: string;
  title: string;
  description: string | null;
  dueDate: string;
  status: "OPEN" | "REACHED";
  color: string | null;
  totalTasks?: number;
  completedTasks?: number;
  percent?: number;
};

const MILESTONE_COLORS = STATUS_COLORS;

export function MilestoneModal({
  projectId,
  milestone,
  readOnly,
  canManage,
  onClose,
}: {
  projectId: string;
  milestone: MilestoneItem | null;
  readOnly: boolean;
  canManage: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const isEdit = Boolean(milestone);
  const [title, setTitle] = useState(milestone?.title ?? "");
  const [dueDate, setDueDate] = useState(
    milestone?.dueDate ? milestone.dueDate.slice(0, 10) : new Date().toISOString().slice(0, 10),
  );
  const [status, setStatus] = useState<"OPEN" | "REACHED">(milestone?.status ?? "OPEN");
  const [color, setColor] = useState(milestone?.color ?? MILESTONE_COLORS[0] ?? "#3b82f6");
  const [description, setDescription] = useState(milestone?.description ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["milestones", projectId] });
    void qc.invalidateQueries({ queryKey: ["project-overview", projectId] });
    void qc.invalidateQueries({ queryKey: ["board", projectId] });
    void qc.invalidateQueries({ queryKey: ["board-aux", projectId] });
    void qc.invalidateQueries({ queryKey: ["project-tasks", projectId] });
    void qc.invalidateQueries({ queryKey: ["task-aux", projectId] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        title: title.trim(),
        dueDate,
        status,
        color,
        description: description.trim() || null,
      };
      const url = isEdit
        ? `/api/projects/${projectId}/milestones/${milestone!.id}`
        : `/api/projects/${projectId}/milestones`;
      const r = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify(payload),
      });
      const json = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(json.error || "Enregistrement impossible");
    },
    onSuccess: () => {
      invalidate();
      toast.success(isEdit ? "Jalon enregistré." : "Jalon créé.");
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const remove = useMutation({
    mutationFn: async () => {
      const r = await fetch(`/api/projects/${projectId}/milestones/${milestone!.id}`, {
        method: "DELETE",
        headers: { Origin: window.location.origin },
      });
      const json = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(json.error || "Suppression impossible");
    },
    onSuccess: () => {
      invalidate();
      toast.success("Jalon supprimé.");
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const disabled = readOnly || save.isPending || remove.isPending;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? "Modifier le jalon" : "Nouveau jalon"}
    >
      <button type="button" aria-label="Fermer" onClick={onClose} className="fixed inset-0 cursor-default" />
      <div className="relative z-10 w-full max-w-md rounded-xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <header className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <Diamond size={15} style={{ color }} fill={color} className="shrink-0" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {isEdit ? (readOnly ? "Détail du jalon" : "Modifier le jalon") : "Nouveau jalon"}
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

        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim() || !dueDate || readOnly) return;
            save.mutate();
          }}
        >
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">Titre du jalon</span>
            <Input
              autoFocus={!readOnly}
              required
              maxLength={200}
              disabled={disabled}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. Mise en production v1.0, Livraison client…"
              className="w-full"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">Date clé</span>
              <Input
                type="date"
                required
                disabled={disabled}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full"
              />
            </label>

            <div className="space-y-1 text-xs">
              <span className="block font-medium text-zinc-700 dark:text-zinc-300">Statut</span>
              <div className="inline-flex h-9 w-full rounded-md border border-zinc-200 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-950">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setStatus("OPEN")}
                  className={cn(
                    "flex flex-1 items-center justify-center gap-1 rounded text-xs font-medium transition-colors",
                    status === "OPEN"
                      ? "bg-white text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-white/10 dark:text-white dark:shadow-none"
                      : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200",
                  )}
                >
                  <Circle size={12} /> Ouvert
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setStatus("REACHED")}
                  className={cn(
                    "flex flex-1 items-center justify-center gap-1 rounded text-xs font-medium transition-colors",
                    status === "REACHED"
                      ? "bg-emerald-600 text-white shadow-sm"
                      : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200",
                  )}
                >
                  <CheckCircle2 size={12} /> Atteint
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-1.5 text-xs">
            <span className="block font-medium text-zinc-700 dark:text-zinc-300">Couleur</span>
            <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Couleur du jalon">
              {MILESTONE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  disabled={disabled}
                  aria-label={`Couleur ${c}`}
                  onClick={() => setColor(c)}
                  className={cn(
                    "h-5 w-5 rounded-full border-2 transition-transform disabled:opacity-50",
                    color === c ? "scale-110 border-zinc-900 dark:border-white" : "border-transparent",
                  )}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">Description (facultative)</span>
            <Textarea
              rows={3}
              maxLength={5000}
              disabled={disabled}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Critères de validation, livrables attendus…"
              className="w-full"
            />
          </label>

          {isEdit && confirmDelete && canManage && (
            <div className="rounded-md border border-red-200 bg-red-50/70 p-3 text-xs text-zinc-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-zinc-300">
              <p className="font-medium text-zinc-900 dark:text-zinc-100">Supprimer « {milestone?.title} » ?</p>
              <p className="mt-0.5 text-[11px] text-zinc-600 dark:text-zinc-400">
                Les tâches rattachées ne seront pas supprimées : elles seront simplement détachées de ce jalon.
              </p>
              <div className="mt-2 flex justify-end gap-1.5">
                <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                  Annuler
                </Button>
                <Button type="button" variant="destructive" size="sm" loading={remove.isPending} onClick={() => remove.mutate()}>
                  {remove.isPending ? "Suppression…" : "Confirmer la suppression"}
                </Button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <div>
              {isEdit && canManage && !confirmDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                >
                  <Trash2 size={13} /> Supprimer
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                {readOnly ? "Fermer" : "Annuler"}
              </Button>
              {!readOnly && (
                <Button type="submit" size="sm" loading={save.isPending} disabled={disabled || !title.trim() || !dueDate}>
                  {save.isPending ? "Enregistrement…" : isEdit ? "Enregistrer" : "Créer le jalon"}
                </Button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
