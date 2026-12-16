"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { FolderKanban, FolderTree, Plus, Search, Settings, Trash2, UsersRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/ToastProvider";
import { ROLE_LABELS, initials } from "@/lib/settings-labels";

type GroupItem = {
  id: string;
  name: string;
  description: string | null;
  members: { id: string; name: string; email: string; disabled: boolean }[];
  spaces: { spaceId: string; spaceName: string; role: string }[];
  projects: { projectId: string; projectName: string; spaceName: string; role: string }[];
};

type UserLite = { id: string; name: string; email: string };
type SpaceLite = { id: string; name: string };
type ProjectLite = { id: string; name: string; spaceName: string };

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

export function GroupsManager({
  initialGroups,
  activeUsers,
  spaces,
  projects,
}: {
  initialGroups: GroupItem[];
  activeUsers: UserLite[];
  spaces: SpaceLite[];
  projects: ProjectLite[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [groups, setGroups] = useState(initialGroups);
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GroupItem | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setGroups(initialGroups); }, [initialGroups]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(
      (g) => g.name.toLowerCase().includes(q) || (g.description ?? "").toLowerCase().includes(q),
    );
  }, [groups, search]);

  const selectedGroup = groups.find((g) => g.id === selectedId) ?? null;

  const createGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      await api("/api/admin/groups", "POST", { name: newName.trim(), description: newDesc.trim() || null });
      setNewName("");
      setNewDesc("");
      setCreateOpen(false);
      toast.success("Groupe créé.");
      router.refresh();
    } catch (ex) {
      toast.error((ex as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api(`/api/admin/groups/${deleteTarget.id}`, "DELETE");
      if (selectedId === deleteTarget.id) setSelectedId(null);
      setGroups((prev) => prev.filter((g) => g.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.success("Groupe supprimé.");
      router.refresh();
    } catch (ex) {
      toast.error((ex as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Groupes ({groups.length})</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Regroupez vos collaborateurs par équipe ou métier pour attribuer des droits sur plusieurs espaces et projets en un clic.
            </p>
          </div>
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus size={14} /> Nouveau groupe
          </Button>
        </div>

        <div className="relative mt-3">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher un groupe…"
            aria-label="Rechercher un groupe"
            className="h-8 w-full pl-9 text-xs"
          />
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50/80 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5">Groupe</th>
                <th className="px-3 py-2.5">Membres</th>
                <th className="px-3 py-2.5">Espaces</th>
                <th className="px-3 py-2.5">Projets</th>
                <th className="w-24 px-4 py-2.5 text-right"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {filtered.map((g) => (
                <tr key={g.id} className="transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                  <td className="px-4 py-3">
                    <button type="button" onClick={() => setSelectedId(g.id)} className="flex items-center gap-2.5 text-left">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        <UsersRound size={15} />
                      </span>
                      <span className="min-w-0">
                        <span className="block font-medium text-zinc-900 hover:underline dark:text-zinc-100">
                          {g.name}
                        </span>
                        {g.description && (
                          <span className="block max-w-xs truncate text-xs text-zinc-500 dark:text-zinc-400">{g.description}</span>
                        )}
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-3 text-xs text-zinc-600 dark:text-zinc-300">
                    {g.members.length} membre{g.members.length > 1 ? "s" : ""}
                  </td>
                  <td className="px-3 py-3 text-xs text-zinc-600 dark:text-zinc-300">
                    {g.spaces.length} espace{g.spaces.length > 1 ? "s" : ""}
                  </td>
                  <td className="px-3 py-3 text-xs text-zinc-600 dark:text-zinc-300">
                    {g.projects.length} projet{g.projects.length > 1 ? "s" : ""}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedId(g.id)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                        aria-label={`Configurer le groupe ${g.name}`}
                        title="Configurer le groupe"
                      >
                        <Settings size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(g)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        aria-label={`Supprimer le groupe ${g.name}`}
                        title="Supprimer le groupe"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-xs text-zinc-400">
                    {groups.length ? "Aucun groupe ne correspond à votre recherche." : "Aucun groupe créé pour le moment."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modale : Nouveau groupe */}
      {createOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Nouveau groupe">
          <button type="button" aria-label="Fermer" onClick={() => setCreateOpen(false)} className="absolute inset-0 bg-black/45 backdrop-blur-[1px]" />
          <div className="relative w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Nouveau groupe</h3>
              <button type="button" onClick={() => setCreateOpen(false)} aria-label="Fermer" className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={createGroup} className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Nom du groupe</label>
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ex. Équipe Infrastructure, Chefs de produit…" required maxLength={80} className="w-full" />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Description (optionnelle)</label>
                <Input value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Périmètre ou rôle de ce groupe" maxLength={300} className="w-full" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Annuler</Button>
                <Button type="submit" loading={busy} disabled={!newName.trim()}>{busy ? "Création…" : "Créer"}</Button>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}

      {/* Modale de confirmation de suppression */}
      {deleteTarget && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Supprimer le groupe">
          <button type="button" aria-label="Fermer" onClick={() => setDeleteTarget(null)} className="absolute inset-0 bg-black/45 backdrop-blur-[1px]" />
          <div className="relative w-full max-w-md space-y-3 rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Supprimer « {deleteTarget.name} » ?</h3>
            <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
              Les membres ne seront pas supprimés, mais perdront les accès hérités de ce groupe.
            </p>
            {(deleteTarget.spaces.length > 0 || deleteTarget.projects.length > 0) && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <p className="font-medium">Ressources impactées :</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {deleteTarget.spaces.map((s) => <li key={s.spaceId}>Espace : {s.spaceName}</li>)}
                  {deleteTarget.projects.map((p) => <li key={p.projectId}>Projet : {p.projectName} ({p.spaceName})</li>)}
                </ul>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>Annuler</Button>
              <Button type="button" variant="destructive" loading={busy} onClick={() => void confirmDelete()}>
                {busy ? "Suppression…" : "Supprimer le groupe"}
              </Button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Panneau latéral : Détail du groupe */}
      {selectedGroup && (
        <GroupDetailDrawer
          group={selectedGroup}
          activeUsers={activeUsers}
          spaces={spaces}
          projects={projects}
          onClose={() => setSelectedId(null)}
          onChanged={() => router.refresh()}
        />
      )}
    </div>
  );
}

function GroupDetailDrawer({
  group,
  activeUsers,
  spaces,
  projects,
  onClose,
  onChanged,
}: {
  group: GroupItem;
  activeUsers: UserLite[];
  spaces: SpaceLite[];
  projects: ProjectLite[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? "");
  const [memberSearch, setMemberSearch] = useState("");
  const [targetType, setTargetType] = useState<"project" | "space">("project");
  const [targetId, setTargetId] = useState("");
  const [targetRole, setTargetRole] = useState<"MANAGER" | "MEMBER" | "VIEWER">("MEMBER");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(group.name);
    setDescription(group.description ?? "");
  }, [group.id, group.name, group.description]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const runAction = async (fn: () => Promise<void>, okText: string) => {
    setBusy(true);
    try {
      await fn();
      onChanged();
      toast.success(okText);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const memberIds = new Set(group.members.map((m) => m.id));
  const candidates = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return activeUsers
      .filter((u) => !memberIds.has(u.id) && (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [activeUsers, group.members, memberSearch]);

  const availableProjects = projects.filter((p) => !group.projects.some((gp) => gp.projectId === p.id));
  const availableSpaces = spaces.filter((s) => !group.spaces.some((gs) => gs.spaceId === s.id));

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label={`Configuration du groupe ${group.name}`}>
      <button type="button" aria-label="Fermer le panneau" onClick={onClose} className="absolute inset-0 bg-black/45 backdrop-blur-[1px]" />
      <aside className="absolute inset-y-0 right-0 flex h-dvh w-full max-w-xl flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{group.name}</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {group.members.length} membre{group.members.length > 1 ? "s" : ""} · {group.projects.length} projet{group.projects.length > 1 ? "s" : ""} · {group.spaces.length} espace{group.spaces.length > 1 ? "s" : ""}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Identité du groupe */}
          <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Informations</h3>
            <div className="space-y-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom du groupe" className="w-full text-xs" />
              <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description (optionnelle)" className="w-full text-xs" />
            </div>
            <Button
              type="button"
              size="sm"
              loading={busy}
              disabled={!name.trim()}
              onClick={() => void runAction(
                () => api(`/api/admin/groups/${group.id}`, "PATCH", { name: name.trim(), description: description.trim() || null }),
                "Groupe mis à jour.",
              )}
            >
              Enregistrer
            </Button>
          </section>

          {/* Membres du groupe */}
          <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Membres du groupe ({group.members.length})
            </h3>
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <Input
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Rechercher un utilisateur actif à ajouter…"
                aria-label="Rechercher un utilisateur à ajouter au groupe"
                className="h-8 w-full pl-9 text-xs"
              />
              {memberSearch.trim() && (
                <ul className="absolute left-0 top-full z-20 mt-1 w-full rounded-md border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-800">
                  {candidates.map((u) => (
                    <li key={u.id}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runAction(async () => {
                          await api(`/api/admin/groups/${group.id}/members`, "POST", { userId: u.id });
                          setMemberSearch("");
                        }, `${u.name} ajouté au groupe.`)}
                        className="flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-700"
                      >
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-[10px] font-semibold text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200">
                          {initials(u.name)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-zinc-800 dark:text-zinc-100">{u.name}</span>
                          <span className="block truncate text-[11px] text-zinc-500">{u.email}</span>
                        </span>
                        <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">Ajouter</span>
                      </button>
                    </li>
                  ))}
                  {!candidates.length && <li className="px-2 py-2 text-xs text-zinc-400">Aucun utilisateur disponible.</li>}
                </ul>
              )}
            </div>

            <ul className="space-y-1.5">
              {group.members.map((m) => (
                <li key={m.id} className="flex items-center gap-2.5 rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-[10px] font-semibold text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200">
                    {initials(m.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">{m.name}</p>
                    <p className="truncate text-[11px] text-zinc-500">{m.email}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(
                      () => api(`/api/admin/groups/${group.id}/members?userId=${encodeURIComponent(m.id)}`, "DELETE"),
                      `${m.name} retiré du groupe.`,
                    )}
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700"
                    aria-label={`Retirer ${m.name} du groupe`}
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
              {!group.members.length && <li className="text-xs text-zinc-400">Aucun membre dans ce groupe.</li>}
            </ul>
          </section>

          {/* Affectations Projets & Espaces */}
          <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Espaces &amp; projets rattachés
            </h3>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={targetType}
                onChange={(e) => { setTargetType(e.target.value as "project" | "space"); setTargetId(""); }}
                className="text-xs"
                aria-label="Type de ressource"
              >
                <option value="project">Projet</option>
                <option value="space">Espace</option>
              </Select>
              <Select value={targetId} onChange={(e) => setTargetId(e.target.value)} className="min-w-[140px] flex-1 text-xs" aria-label="Ressource à rattacher">
                <option value="">Choisir…</option>
                {targetType === "project"
                  ? availableProjects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.spaceName})</option>)
                  : availableSpaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
              <Select value={targetRole} onChange={(e) => setTargetRole(e.target.value as "MANAGER" | "MEMBER" | "VIEWER")} className="text-xs" aria-label="Rôle attribué">
                {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || !targetId}
                onClick={() => void runAction(async () => {
                  await api(`/api/admin/groups/${group.id}/assignments`, "POST", { target: targetType, targetId, role: targetRole });
                  setTargetId("");
                }, "Affectation enregistrée.")}
              >
                <Plus size={13} /> Affecter
              </Button>
            </div>

            <div className="space-y-2 pt-1">
              {group.spaces.map((s) => (
                <div key={s.spaceId} className="flex items-center gap-2 rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
                  <FolderTree size={14} className="shrink-0 text-zinc-500" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">{s.spaceName}</p>
                    <p className="text-[10px] uppercase tracking-wider text-zinc-400">Espace</p>
                  </div>
                  <Select
                    value={s.role}
                    disabled={busy}
                    aria-label={`Rôle sur l’espace ${s.spaceName}`}
                    onChange={(e) => void runAction(
                      () => api(`/api/admin/groups/${group.id}/assignments`, "POST", { target: "space", targetId: s.spaceId, role: e.target.value }),
                      "Rôle mis à jour.",
                    )}
                    className="h-7 text-[11px]"
                  >
                    {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(
                      () => api(`/api/admin/groups/${group.id}/assignments?target=space&targetId=${encodeURIComponent(s.spaceId)}`, "DELETE"),
                      "Affectation retirée.",
                    )}
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700"
                    aria-label={`Retirer de l’espace ${s.spaceName}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}

              {group.projects.map((p) => (
                <div key={p.projectId} className="flex items-center gap-2 rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
                  <FolderKanban size={14} className="shrink-0 text-zinc-500" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">{p.projectName}</p>
                    <p className="truncate text-[10px] text-zinc-400">Projet · {p.spaceName}</p>
                  </div>
                  <Select
                    value={p.role}
                    disabled={busy}
                    aria-label={`Rôle sur le projet ${p.projectName}`}
                    onChange={(e) => void runAction(
                      () => api(`/api/admin/groups/${group.id}/assignments`, "POST", { target: "project", targetId: p.projectId, role: e.target.value }),
                      "Rôle mis à jour.",
                    )}
                    className="h-7 text-[11px]"
                  >
                    {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(
                      () => api(`/api/admin/groups/${group.id}/assignments?target=project&targetId=${encodeURIComponent(p.projectId)}`, "DELETE"),
                      "Affectation retirée.",
                    )}
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700"
                    aria-label={`Retirer du projet ${p.projectName}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}

              {group.spaces.length === 0 && group.projects.length === 0 && (
                <p className="text-xs text-zinc-400">Ce groupe n’est rattaché à aucun espace ni projet.</p>
              )}
            </div>
          </section>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
