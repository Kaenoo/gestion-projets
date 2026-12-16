"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, FolderKanban, FolderTree, Plus, Search, Settings, Trash2, UsersRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/ToastProvider";
import { ROLE_LABELS, initials } from "@/lib/settings-labels";

type SpaceItem = {
  id: string;
  name: string;
  projects: { id: string; name: string; visibility: string }[];
  members: { userId: string; role: string; user: { id: string; name: string; email: string; disabled: boolean } }[];
  groupMembers: { groupId: string; role: string; group: { id: string; name: string; memberCount: number } }[];
};

type UserLite = { id: string; name: string; email: string };
type GroupLite = { id: string; name: string; memberCount: number };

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

export function SpacesManager({
  initialSpaces,
  activeUsers,
  allGroups,
}: {
  initialSpaces: SpaceItem[];
  activeUsers: UserLite[];
  allGroups: GroupLite[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [spaces, setSpaces] = useState(initialSpaces);
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SpaceItem | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setSpaces(initialSpaces); }, [initialSpaces]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return spaces;
    return spaces.filter(
      (s) => s.name.toLowerCase().includes(q) || s.projects.some((p) => p.name.toLowerCase().includes(q)),
    );
  }, [spaces, search]);

  const selectedSpace = spaces.find((s) => s.id === selectedId) ?? null;

  const createSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      await api("/api/spaces", "POST", { name: newName.trim() });
      setNewName("");
      setCreateOpen(false);
      toast.success("Espace créé.");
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
      await api(`/api/spaces/${deleteTarget.id}`, "DELETE");
      if (selectedId === deleteTarget.id) setSelectedId(null);
      setSpaces((prev) => prev.filter((s) => s.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.success("Espace supprimé.");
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
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Espaces ({spaces.length})</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Structurez vos projets par pôle ou département et gérez les membres et groupes rattachés.
            </p>
          </div>
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus size={14} /> Nouvel espace
          </Button>
        </div>

        <div className="relative mt-3">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher un espace ou un projet…"
            aria-label="Rechercher un espace"
            className="h-8 w-full pl-9 text-xs"
          />
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50/80 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5">Espace</th>
                <th className="px-3 py-2.5">Projets</th>
                <th className="px-3 py-2.5">Membres</th>
                <th className="px-3 py-2.5">Groupes</th>
                <th className="w-24 px-4 py-2.5 text-right"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {filtered.map((s) => (
                <tr key={s.id} className="transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                  <td className="px-4 py-3">
                    <button type="button" onClick={() => setSelectedId(s.id)} className="flex items-center gap-2.5 text-left">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        <FolderTree size={15} />
                      </span>
                      <span className="font-medium text-zinc-900 hover:underline dark:text-zinc-100">
                        {s.name}
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-3 text-xs text-zinc-600 dark:text-zinc-300">
                    {s.projects.length} projet{s.projects.length > 1 ? "s" : ""}
                  </td>
                  <td className="px-3 py-3 text-xs text-zinc-600 dark:text-zinc-300">
                    {s.members.length} membre{s.members.length > 1 ? "s" : ""}
                  </td>
                  <td className="px-3 py-3 text-xs text-zinc-600 dark:text-zinc-300">
                    {s.groupMembers.length} groupe{s.groupMembers.length > 1 ? "s" : ""}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedId(s.id)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                        aria-label={`Configurer l’espace ${s.name}`}
                        title="Configurer l’espace"
                      >
                        <Settings size={15} />
                      </button>
                      <button
                        type="button"
                        disabled={s.projects.length > 0}
                        onClick={() => setDeleteTarget(s)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-35 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        aria-label={`Supprimer l’espace ${s.name}`}
                        title={s.projects.length > 0 ? "Retirez ou supprimez d’abord les projets de cet espace" : "Supprimer l’espace"}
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
                    Aucun espace trouvé.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modale : Nouvel espace */}
      {createOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Nouvel espace">
          <button type="button" aria-label="Fermer" onClick={() => setCreateOpen(false)} className="absolute inset-0 bg-black/45 backdrop-blur-[1px]" />
          <div className="relative w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Nouvel espace</h3>
              <button type="button" onClick={() => setCreateOpen(false)} aria-label="Fermer" className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={createSpace} className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Nom de l’espace</label>
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ex. Informatique, Marketing, Produit…" required maxLength={100} className="w-full" />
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
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Supprimer l’espace">
          <button type="button" aria-label="Fermer" onClick={() => setDeleteTarget(null)} className="absolute inset-0 bg-black/45 backdrop-blur-[1px]" />
          <div className="relative w-full max-w-md space-y-3 rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Supprimer l’espace « {deleteTarget.name} » ?</h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-300">
              Cet espace ne contient aucun projet et sera supprimé définitivement.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>Annuler</Button>
              <Button type="button" variant="destructive" loading={busy} onClick={() => void confirmDelete()}>
                {busy ? "Suppression…" : "Supprimer"}
              </Button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Panneau latéral : Détail de l'espace */}
      {selectedSpace && (
        <SpaceDetailDrawer
          space={selectedSpace}
          activeUsers={activeUsers}
          allGroups={allGroups}
          onClose={() => setSelectedId(null)}
          onChanged={() => router.refresh()}
        />
      )}
    </div>
  );
}

function SpaceDetailDrawer({
  space,
  activeUsers,
  allGroups,
  onClose,
  onChanged,
}: {
  space: SpaceItem;
  activeUsers: UserLite[];
  allGroups: GroupLite[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(space.name);
  const [memberSearch, setMemberSearch] = useState("");
  const [newMemberRole, setNewMemberRole] = useState<"MANAGER" | "MEMBER" | "VIEWER">("MEMBER");
  const [groupId, setGroupId] = useState("");
  const [groupRole, setGroupRole] = useState<"MANAGER" | "MEMBER" | "VIEWER">("MEMBER");
  const [busy, setBusy] = useState(false);

  useEffect(() => { setName(space.name); }, [space.id, space.name]);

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

  const memberIds = new Set(space.members.map((m) => m.userId));
  const candidates = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return activeUsers
      .filter((u) => !memberIds.has(u.id) && (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [activeUsers, space.members, memberSearch]);

  const availableGroups = allGroups.filter((g) => !space.groupMembers.some((gm) => gm.groupId === g.id));

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label={`Configuration de l’espace ${space.name}`}>
      <button type="button" aria-label="Fermer le panneau" onClick={onClose} className="absolute inset-0 bg-black/45 backdrop-blur-[1px]" />
      <aside className="absolute inset-y-0 right-0 flex h-dvh w-full max-w-xl flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{space.name}</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {space.projects.length} projet{space.projects.length > 1 ? "s" : ""} · {space.members.length} membre{space.members.length > 1 ? "s" : ""} · {space.groupMembers.length} groupe{space.groupMembers.length > 1 ? "s" : ""}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Renommer */}
          <section className="space-y-2.5 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Nom de l’espace</h3>
            <div className="flex items-center gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} className="flex-1 text-xs" />
              <Button
                type="button"
                size="sm"
                loading={busy}
                disabled={!name.trim() || name.trim() === space.name}
                onClick={() => void runAction(
                  () => api(`/api/spaces/${space.id}`, "PATCH", { name: name.trim() }),
                  "Espace renommé.",
                )}
              >
                Renommer
              </Button>
            </div>
          </section>

          {/* Projets rattachés */}
          <section className="space-y-2.5 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Projets rattachés ({space.projects.length})
            </h3>
            <ul className="space-y-1.5">
              {space.projects.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/projects/${p.id}`}
                    onClick={onClose}
                    className="flex items-center justify-between rounded-md bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100 hover:text-zinc-950 dark:bg-zinc-800/50 dark:text-zinc-100 dark:hover:bg-zinc-800 dark:hover:text-white"
                  >
                    <span className="inline-flex items-center gap-2 truncate">
                      <FolderKanban size={14} className="shrink-0 text-zinc-500" />
                      <span className="truncate">{p.name}</span>
                    </span>
                    <ExternalLink size={12} className="shrink-0 opacity-60" />
                  </Link>
                </li>
              ))}
              {!space.projects.length && <li className="text-xs text-zinc-400">Aucun projet dans cet espace.</li>}
            </ul>
          </section>

          {/* Membres directs de l'espace */}
          <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Membres ({space.members.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <Input
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Rechercher un collaborateur…"
                  aria-label="Rechercher un membre à ajouter à l'espace"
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
                            await api(`/api/spaces/${space.id}/members`, "POST", { email: u.email, role: newMemberRole });
                            setMemberSearch("");
                          }, `${u.name} ajouté à l’espace.`)}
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
                    {!candidates.length && <li className="px-2 py-2 text-xs text-zinc-400">Aucun collaborateur disponible.</li>}
                  </ul>
                )}
              </div>
              <Select value={newMemberRole} onChange={(e) => setNewMemberRole(e.target.value as "MANAGER" | "MEMBER" | "VIEWER")} className="h-8 text-xs" aria-label="Rôle par défaut du membre ajouté">
                {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </div>

            <ul className="space-y-1.5">
              {space.members.map((m) => (
                <li key={m.userId} className="flex items-center gap-2.5 rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-[10px] font-semibold text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200">
                    {initials(m.user.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">{m.user.name}</p>
                    <p className="truncate text-[11px] text-zinc-500">{m.user.email}</p>
                  </div>
                  <Select
                    value={m.role}
                    disabled={busy}
                    aria-label={`Rôle de ${m.user.name}`}
                    onChange={(e) => void runAction(
                      () => api(`/api/spaces/${space.id}/members`, "PATCH", { userId: m.userId, role: e.target.value }),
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
                      () => api(`/api/spaces/${space.id}/members?userId=${encodeURIComponent(m.userId)}`, "DELETE"),
                      `${m.user.name} retiré de l’espace.`,
                    )}
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700"
                    aria-label={`Retirer ${m.user.name}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
              {!space.members.length && <li className="text-xs text-zinc-400">Aucun membre individuel.</li>}
            </ul>
          </section>

          {/* Groupes rattachés à l'espace */}
          <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Groupes rattachés ({space.groupMembers.length})
            </h3>
            {availableGroups.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Select value={groupId} onChange={(e) => setGroupId(e.target.value)} className="min-w-[140px] flex-1 text-xs" aria-label="Choisir un groupe">
                  <option value="">Rattacher un groupe…</option>
                  {availableGroups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.memberCount})</option>)}
                </Select>
                <Select value={groupRole} onChange={(e) => setGroupRole(e.target.value as "MANAGER" | "MEMBER" | "VIEWER")} className="text-xs" aria-label="Rôle du groupe">
                  {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || !groupId}
                  onClick={() => void runAction(async () => {
                    await api(`/api/spaces/${space.id}/groups`, "POST", { groupId, role: groupRole });
                    setGroupId("");
                  }, "Groupe rattaché à l’espace.")}
                >
                  <Plus size={13} /> Ajouter
                </Button>
              </div>
            )}
            <ul className="space-y-1.5">
              {space.groupMembers.map((gm) => (
                <li key={gm.groupId} className="flex items-center gap-2.5 rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-800/50">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-300">
                    <UsersRound size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">{gm.group.name}</p>
                    <p className="text-[11px] text-zinc-500">{gm.group.memberCount} membre{gm.group.memberCount > 1 ? "s" : ""}</p>
                  </div>
                  <Select
                    value={gm.role}
                    disabled={busy}
                    aria-label={`Rôle du groupe ${gm.group.name}`}
                    onChange={(e) => void runAction(
                      () => api(`/api/spaces/${space.id}/groups`, "POST", { groupId: gm.groupId, role: e.target.value }),
                      "Rôle du groupe mis à jour.",
                    )}
                    className="h-7 text-[11px]"
                  >
                    {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(
                      () => api(`/api/spaces/${space.id}/groups?groupId=${encodeURIComponent(gm.groupId)}`, "DELETE"),
                      "Groupe retiré de l’espace.",
                    )}
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700"
                    aria-label={`Retirer le groupe ${gm.group.name}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
              {!space.groupMembers.length && <li className="text-xs text-zinc-400">Aucun groupe rattaché.</li>}
            </ul>
          </section>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
