"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ListChecks, Loader2, Moon, Plus, Search, Sun, X } from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";

type ProjectLite = { id: string; name: string; statuses: { id: string; name: string }[] };
type Result = { kind: "task" | "project" | "action"; id: string; label: string; sub?: string; projectId?: string };

export function CommandPalette({
  open,
  onClose,
  projects,
  currentProjectId,
}: {
  open: boolean;
  onClose: () => void;
  projects: ProjectLite[];
  currentProjectId?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [index, setIndex] = useState(0);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createProject, setCreateProject] = useState(currentProjectId ?? projects[0]?.id ?? "");
  const [createStatus, setCreateStatus] = useState("");
  const [createTemplateId, setCreateTemplateId] = useState("");
  const [projectTemplates, setProjectTemplates] = useState<{ id: string; title: string; statusId: string }[]>([]);
  const [title, setTitle] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const actions = useMemo<Result[]>(() => {
    const base: Result[] = [
      { kind: "action", id: "theme", label: "Basculer le thème clair / sombre" },
      { kind: "action", id: "create", label: "Créer une tâche" },
    ];
    if (currentProjectId) {
      base.push(
        { kind: "action", id: "view:apercu", label: "Ouvrir la vue Aperçu" },
        { kind: "action", id: "view:kanban", label: "Ouvrir la vue Kanban" },
        { kind: "action", id: "view:liste", label: "Ouvrir la vue Liste" },
        { kind: "action", id: "view:gantt", label: "Ouvrir la vue Gantt" },
      );
    }
    return base.filter((a) => !q || a.label.toLowerCase().includes(q.toLowerCase()));
  }, [q, currentProjectId]);

  useEffect(() => {
    if (!open) {
      setCreating(false);
      setTitle("");
      setCreateTemplateId("");
      setProjectTemplates([]);
      return;
    }
    const target = projects.find((p) => p.id === currentProjectId) ?? projects[0];
    setCreateProject(target?.id ?? "");
    setCreateStatus(target?.statuses[0]?.id ?? "");
    setQ(""); setResults([]); setIndex(0);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open, projects, currentProjectId]);

  useEffect(() => {
    const onCreate = () => {
      setCreating(true);
      const target = projects.find((p) => p.id === currentProjectId) ?? projects[0];
      setCreateProject(target?.id ?? "");
      setCreateStatus(target?.statuses[0]?.id ?? "");
      setTimeout(() => inputRef.current?.focus(), 0);
    };
    window.addEventListener("app:palette-create", onCreate);
    return () => window.removeEventListener("app:palette-create", onCreate);
  }, [projects, currentProjectId]);

  useEffect(() => {
    if (!open || q.trim().length < 2 || creating) { setResults([]); return; }
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { cache: "no-store" });
        if (!r.ok) return;
        const json = await r.json();
        if (!alive) return;
        setResults([
          ...(json.projects ?? []).map((p: { id: string; name: string }) => ({
            kind: "project", id: p.id, label: p.name, sub: "Projet",
          })),
          ...(json.tasks ?? []).map((t: { id: string; number: number; title: string; projectId: string; project: { name: string } }) => ({
            kind: "task", id: t.id, label: `#${t.number} ${t.title}`, sub: t.project.name, projectId: t.projectId,
          })),
        ]);
        setIndex(0);
      } catch {}
    }, 180);
    return () => { alive = false; clearTimeout(timer); };
  }, [q, open, creating]);

  useEffect(() => {
    if (!open || !creating || !createProject) {
      setProjectTemplates([]);
      setCreateTemplateId("");
      return;
    }
    let alive = true;
    fetch(`/api/projects/${createProject}/task-templates`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { templates: [] }))
      .then((json: { templates?: { id: string; title: string; statusId: string }[] }) => {
        if (!alive) return;
        setProjectTemplates(Array.isArray(json.templates) ? json.templates : []);
        setCreateTemplateId("");
      })
      .catch(() => { if (alive) setProjectTemplates([]); });
    return () => { alive = false; };
  }, [open, creating, createProject]);

  if (!open) return null;

  const statuses = projects.find((p) => p.id === createProject)?.statuses ?? [];
  const items: Result[] = creating ? [] : [...actions, ...results];

  const run = async (item: Result) => {
    if (item.kind === "action") {
      if (item.id === "theme") {
        const next = !document.documentElement.classList.contains("dark");
        document.documentElement.classList.toggle("dark", next);
        try { localStorage.setItem("theme", next ? "dark" : "light"); } catch {}
        onClose();
      } else if (item.id === "create") {
        setCreating(true);
        setCreateStatus(statuses[0]?.id ?? "");
      } else if (item.id.startsWith("view:")) {
        window.dispatchEvent(new CustomEvent("app:set-view", { detail: item.id.slice(5) }));
        onClose();
      }
      return;
    }
    if (item.kind === "project") { router.push(`/projects/${item.id}`); onClose(); return; }
    if (item.kind === "task" && item.projectId) {
      window.dispatchEvent(new CustomEvent("app:open-task", { detail: { projectId: item.projectId, taskId: item.id } }));
      router.push(`/projects/${item.projectId}?tache=${item.id}`);
      onClose();
    }
  };

  const create = async () => {
    if (busy) return;
    if (createTemplateId) {
      setBusy(true);
      try {
        const r = await fetch(`/api/tasks/${createTemplateId}/duplicate`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: window.location.origin },
          body: JSON.stringify({
            ...(createStatus ? { statusId: createStatus } : {}),
            ...(title.trim() ? { title: title.trim() } : {}),
          }),
        });
        const json = (await r.json().catch(() => ({}))) as { id?: string; error?: string };
        if (!r.ok) { toast.error(json.error || "Instanciation impossible"); return; }
        toast.success("Tâche créée depuis le modèle.");
        onClose();
        if (json.id) {
          window.dispatchEvent(new CustomEvent("app:open-task", { detail: { projectId: createProject, taskId: json.id } }));
          router.push(`/projects/${createProject}?tache=${json.id}`);
        } else {
          router.push(`/projects/${createProject}`);
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!title.trim() || !createStatus) { toast.error("Renseignez un titre et un statut."); return; }
    setBusy(true);
    try {
      const r = await fetch(`/api/projects/${createProject}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({ title: title.trim(), statusId: createStatus }),
      });
      if (!r.ok) { toast.error("Création impossible."); return; }
      toast.success("Tâche créée.");
      onClose();
      router.push(`/projects/${createProject}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/50 p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Palette de commandes">
      <button type="button" className="absolute inset-0" aria-label="Fermer la palette" onClick={onClose} />
      <div className="relative w-full max-w-xl overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        {creating ? (
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Créer une tâche</h2>
              <button type="button" aria-label="Fermer" onClick={onClose} className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"><X size={16} /></button>
            </div>
            <select value={createProject} onChange={(e) => { setCreateProject(e.target.value); const s = projects.find((p) => p.id === e.target.value)?.statuses[0]?.id ?? ""; setCreateStatus(s); }} className="w-full">
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select value={createStatus} onChange={(e) => setCreateStatus(e.target.value)} className="w-full">
              {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {projectTemplates.length > 0 && (
              <select
                value={createTemplateId}
                onChange={(e) => {
                  const id = e.target.value;
                  setCreateTemplateId(id);
                  const picked = projectTemplates.find((t) => t.id === id);
                  if (picked?.statusId) setCreateStatus(picked.statusId);
                }}
                aria-label="Depuis un modèle"
                className="w-full"
              >
                <option value="">Tâche vierge (sans modèle)</option>
                {projectTemplates.map((t) => (
                  <option key={t.id} value={t.id}>Modèle · {t.title}</option>
                ))}
              </select>
            )}
            <input ref={inputRef} value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void create(); }} placeholder={createTemplateId ? "Titre personnalisé (facultatif — conserve celui du modèle)" : "Titre de la tâche"} className="w-full" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCreating(false)} className="rounded-md px-3 py-1.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">Retour</button>
              <button type="button" disabled={busy} onClick={() => void create()} className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white">
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Créer
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 border-b border-zinc-200 px-4 dark:border-zinc-800">
              <Search size={16} className="text-zinc-400" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, items.length - 1)); }
                  if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
                  if (e.key === "Enter" && items[index]) void run(items[index]!);
                }}
                placeholder="Rechercher une tâche, un projet, une action…"
                className="w-full border-0 bg-transparent px-0 py-3 shadow-none outline-none ring-0 placeholder:text-zinc-400 focus:ring-0 dark:bg-transparent"
              />
              <kbd className="rounded border border-zinc-200 px-1.5 text-[10px] text-zinc-400 dark:border-zinc-700">Échap</kbd>
            </div>
            <ul className="max-h-80 overflow-y-auto p-2" role="listbox">
              {items.map((item, i) => (
                <li key={`${item.kind}-${item.id}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={i === index}
                    onMouseEnter={() => setIndex(i)}
                    onClick={() => void run(item)}
                    className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left transition-colors ${i === index ? "bg-zinc-100 font-medium text-zinc-950 dark:bg-white/10 dark:text-white" : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.05]"}`}
                  >
                    {item.kind === "task" ? <ListChecks size={15} /> : item.kind === "project" ? <Check size={15} /> : item.id === "theme" ? (document.documentElement.classList.contains("dark") ? <Sun size={15} /> : <Moon size={15} />) : <Plus size={15} />}
                    <span className="flex-1 truncate">{item.label}</span>
                    {item.sub && <span className="text-xs text-zinc-400">{item.sub}</span>}
                  </button>
                </li>
              ))}
              {!items.length && <li className="px-3 py-6 text-center text-sm text-zinc-400">Aucun résultat</li>}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
