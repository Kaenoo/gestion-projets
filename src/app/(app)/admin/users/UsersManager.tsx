"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Check, ChevronDown, ChevronRight, Copy, KeyRound, MailPlus, Plus, RefreshCw, Search, Settings, Shield, Trash2, UserPlus, UsersRound, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/ToastProvider";
import { ROLE_LABELS, initials } from "@/lib/settings-labels";
import { cn } from "@/lib/utils";

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: "ADMIN" | "USER";
  disabled: boolean;
  groups: { id: string; name: string }[];
  projectCount: number;
};

type InvitationRow = {
  id: string;
  email: string;
  role: "ADMIN" | "USER";
  expiresAt: string;
  usedAt: string | null;
  status: "USED" | "EXPIRED" | "PENDING";
};

type AccessSource = {
  type: "ADMIN" | "DIRECT" | "GROUP" | "SPACE" | "SPACE_GROUP" | "PUBLIC";
  label: string;
  role: "MANAGER" | "MEMBER" | "VIEWER";
};

type UserDetailPayload = {
  user: { id: string; email: string; name: string; role: "ADMIN" | "USER"; disabled: boolean; hasAvatar: boolean; createdAt: string };
  groups: { id: string; name: string }[];
  spaceAccesses: {
    spaceId: string;
    spaceName: string;
    directRole: "MANAGER" | "MEMBER" | "VIEWER" | null;
    effectiveRole: "MANAGER" | "MEMBER" | "VIEWER";
    sources: AccessSource[];
  }[];
  projectAccesses: {
    projectId: string;
    projectName: string;
    spaceId: string;
    spaceName: string;
    visibility: "PUBLIC_INTERNAL" | "PRIVATE";
    directRole: "MANAGER" | "MEMBER" | "VIEWER" | null;
    effectiveRole: "MANAGER" | "MEMBER" | "VIEWER";
    sources: AccessSource[];
  }[];
  catalog: {
    groups: { id: string; name: string }[];
    spaces: { id: string; name: string }[];
    projects: { id: string; name: string; spaceName: string }[];
  };
};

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

function generatePassword() {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*";
  const arr = new Uint32Array(14);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join("");
}

export function UsersManager({
  currentUserId,
  initialUsers,
  initialInvitations,
}: {
  currentUserId: string;
  initialUsers: UserRow[];
  initialInvitations: InvitationRow[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [users, setUsers] = useState(initialUsers);
  const [invitations, setInvitations] = useState(initialInvitations);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [showInvitations, setShowInvitations] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteResult, setInviteResult] = useState<{ url: string; email: string } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [recentLinks, setRecentLinks] = useState<Record<string, string>>({});
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  useEffect(() => { setUsers(initialUsers); }, [initialUsers]);
  useEffect(() => { setInvitations(initialInvitations); }, [initialInvitations]);

  const activeCount = users.filter((u) => !u.disabled).length;
  const pendingInvCount = invitations.filter((i) => i.status === "PENDING").length;

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter === "active" && u.disabled) return false;
      if (statusFilter === "disabled" && !u.disabled) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q)
        || u.email.toLowerCase().includes(q)
        || u.groups.some((g) => g.name.toLowerCase().includes(q))
      );
    });
  }, [users, search, statusFilter]);

  const revokeInvitation = async (id: string) => {
    try {
      await api(`/api/admin/invitations?id=${encodeURIComponent(id)}`, "DELETE");
      setInvitations((prev) => prev.filter((i) => i.id !== id));
      toast.success("Invitation révoquée.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUrl(true);
      toast.info("Lien copié dans le presse-papiers.");
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {}
  };

  return (
    <div className="space-y-4">
      {/* En-tête : compteur + recherche + filtres + 2 boutons d'action */}
      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Utilisateurs</h2>
            <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {activeCount} utilisateur{activeCount > 1 ? "s" : ""} actif{activeCount > 1 ? "s" : ""} · {users.length} au total
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => { setInviteResult(null); setInviteOpen(true); }}>
              <MailPlus size={14} /> Inviter
            </Button>
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <UserPlus size={14} /> Créer un utilisateur
            </Button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher par nom, e-mail ou groupe…"
              aria-label="Rechercher un utilisateur"
              className="h-8 w-full pl-9 text-xs"
            />
          </div>
          <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-100/80 p-0.5 text-xs dark:border-zinc-800 dark:bg-zinc-950" role="group" aria-label="Filtrer par statut">
            {([
              ["all", "Tous"],
              ["active", "Actifs"],
              ["disabled", "Désactivés"],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setStatusFilter(val)}
                className={cn(
                  "rounded px-2.5 py-1 font-medium transition-colors",
                  statusFilter === val
                    ? "bg-white text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-white/10 dark:text-white dark:shadow-none"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Section repliable : Invitations */}
      <section className="rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <button
          type="button"
          onClick={() => setShowInvitations((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-800/50"
          aria-expanded={showInvitations}
        >
          <span className="inline-flex items-center gap-2">
            {showInvitations ? <ChevronDown size={14} className="text-zinc-400" /> : <ChevronRight size={14} className="text-zinc-400" />}
            <span>Invitations</span>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {pendingInvCount} en attente · {invitations.length} au total
            </span>
          </span>
          <span className="text-[11px] text-zinc-400">{showInvitations ? "Masquer" : "Afficher"}</span>
        </button>

        {showInvitations && (
          <div className="border-t border-zinc-100 dark:border-zinc-800">
            {invitations.length === 0 ? (
              <p className="px-4 py-5 text-center text-xs text-zinc-400">Aucune invitation enregistrée.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-100 bg-zinc-50/80 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-400">
                    <tr>
                      <th className="px-4 py-2">E-mail</th>
                      <th className="px-3 py-2">Rôle global</th>
                      <th className="px-3 py-2">Statut</th>
                      <th className="px-3 py-2">Expiration</th>
                      <th className="px-4 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {invitations.map((inv) => {
                      const link = recentLinks[inv.id];
                      return (
                        <tr key={inv.id} className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                          <td className="px-4 py-2.5 font-medium text-zinc-800 dark:text-zinc-100">{inv.email}</td>
                          <td className="px-3 py-2.5 text-zinc-600 dark:text-zinc-300">
                            {inv.role === "ADMIN" ? "Administrateur" : "Utilisateur"}
                          </td>
                          <td className="px-3 py-2.5">
                            {inv.status === "USED" && (
                              <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                Utilisée
                              </span>
                            )}
                            {inv.status === "EXPIRED" && (
                              <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                Expirée
                              </span>
                            )}
                            {inv.status === "PENDING" && (
                              <span className="inline-flex rounded-full bg-zinc-200/80 px-2 py-0.5 text-[11px] font-medium text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                                En attente
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-zinc-500 dark:text-zinc-400">
                            {new Date(inv.expiresAt).toLocaleDateString("fr-FR")}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              {link && inv.status === "PENDING" && (
                                <button
                                  type="button"
                                  onClick={() => void copyText(`${window.location.origin}${link}`)}
                                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                                  title="Copier le lien d'invitation"
                                >
                                  <Copy size={12} /> Copier
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void revokeInvitation(inv.id)}
                                className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800 dark:hover:text-red-400"
                                aria-label={`Supprimer l’invitation de ${inv.email}`}
                                title="Révoquer / supprimer"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Liste des utilisateurs : tableau sobre + une seule icône rouage à droite */}
      <section className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50/80 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5">Nom &amp; e-mail</th>
                <th className="px-3 py-2.5">Rôle global</th>
                <th className="px-3 py-2.5">Groupes</th>
                <th className="px-3 py-2.5">Projets</th>
                <th className="px-3 py-2.5">Statut</th>
                <th className="w-14 px-4 py-2.5 text-right"><span className="sr-only">Configurer</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {filteredUsers.map((u) => (
                <tr key={u.id} className="transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-xs font-semibold text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                        {initials(u.name)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">{u.name}</p>
                        <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">{u.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
                      u.role === "ADMIN"
                        ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                        : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
                    )}>
                      {u.role === "ADMIN" && <Shield size={11} />}
                      {u.role === "ADMIN" ? "Administrateur" : "Utilisateur"}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    {u.groups.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {u.groups.slice(0, 2).map((g) => (
                          <span key={g.id} className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                            {g.name}
                          </span>
                        ))}
                        {u.groups.length > 2 && (
                          <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                            +{u.groups.length - 2}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-zinc-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-zinc-600 dark:text-zinc-300">
                    {u.projectCount} projet{u.projectCount > 1 ? "s" : ""}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={cn(
                      "inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium",
                      u.disabled
                        ? "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                        : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
                    )}>
                      {u.disabled ? "Désactivé" : "Actif"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedUserId(u.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                      aria-label={`Configurer ${u.name}`}
                      title={`Configurer ${u.name}`}
                    >
                      <Settings size={15} />
                    </button>
                  </td>
                </tr>
              ))}
              {filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-xs text-zinc-400">
                    Aucun utilisateur ne correspond à votre recherche.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modale : Créer un utilisateur */}
      {createOpen && (
        <Modal title="Créer un utilisateur" onClose={() => setCreateOpen(false)}>
          <CreateUserModalForm
            onSuccess={() => {
              setCreateOpen(false);
              toast.success("Utilisateur créé.");
              router.refresh();
            }}
            onCancel={() => setCreateOpen(false)}
          />
        </Modal>
      )}

      {/* Modale : Inviter */}
      {inviteOpen && (
        <Modal title="Inviter un collaborateur" onClose={() => setInviteOpen(false)}>
          {inviteResult ? (
            <div className="space-y-3">
              <p className="text-xs text-zinc-600 dark:text-zinc-300">
                Lien d’invitation à usage unique généré pour <strong>{inviteResult.email}</strong> :
              </p>
              <div className="flex items-center gap-2 rounded-md border border-zinc-200 bg-zinc-50 p-2 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-800">
                <span className="min-w-0 flex-1 truncate">{`${typeof window !== "undefined" ? window.location.origin : ""}${inviteResult.url}`}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText(`${window.location.origin}${inviteResult.url}`)}
                >
                  {copiedUrl ? <Check size={13} /> : <Copy size={13} />}
                  {copiedUrl ? "Copié" : "Copier"}
                </Button>
              </div>
              <div className="flex justify-end">
                <Button type="button" onClick={() => setInviteOpen(false)}>Fermer</Button>
              </div>
            </div>
          ) : (
            <InviteModalForm
              onSuccess={(res, email) => {
                setInviteResult({ url: res.url, email });
                if (res.id) setRecentLinks((prev) => ({ ...prev, [res.id]: res.url }));
                const createdInv = res.invitation;
                if (createdInv) {
                  setInvitations((prev) => [createdInv, ...prev.filter((i) => i.email !== email || i.usedAt)]);
                }
                setShowInvitations(true);
                toast.success("Lien d’invitation généré.");
                router.refresh();
              }}
              onCancel={() => setInviteOpen(false)}
            />
          )}
        </Modal>
      )}

      {/* Panneau latéral (slide-over) : Configuration utilisateur */}
      {selectedUserId && (
        <UserConfigDrawer
          userId={selectedUserId}
          currentUserId={currentUserId}
          onClose={() => setSelectedUserId(null)}
          onChanged={() => {
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function CreateUserModalForm({ onSuccess, onCancel }: { onSuccess: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"USER" | "ADMIN">("USER");
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await api("/api/admin/users", "POST", { name, email, password, role });
          onSuccess();
        } catch (ex) {
          toast.error((ex as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Nom complet</label>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Claire Martin" required className="w-full" />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Adresse e-mail</label>
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="claire@example.com" required className="w-full" />
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Mot de passe initial</label>
          <button
            type="button"
            onClick={() => setPassword(generatePassword())}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-950 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            <RefreshCw size={11} /> Générer
          </button>
        </div>
        <Input type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="8 caractères minimum" minLength={8} required className="w-full font-mono text-xs" />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Rôle global</label>
        <Select value={role} onChange={(e) => setRole(e.target.value as "USER" | "ADMIN")} className="w-full">
          <option value="USER">Utilisateur</option>
          <option value="ADMIN">Administrateur</option>
        </Select>
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Annuler</Button>
        <Button type="submit" loading={busy}>{busy ? "Création…" : "Créer"}</Button>
      </div>
    </form>
  );
}

function InviteModalForm({
  onSuccess,
  onCancel,
}: {
  onSuccess: (res: { id: string; url: string; invitation?: InvitationRow }, email: string) => void;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"USER" | "ADMIN">("USER");
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const res = await api("/api/admin/invitations", "POST", { email, role, expiresInDays: days });
          onSuccess(res, email);
        } catch (ex) {
          toast.error((ex as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Adresse e-mail</label>
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nouveau@example.com" required className="w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Rôle global</label>
          <Select value={role} onChange={(e) => setRole(e.target.value as "USER" | "ADMIN")} className="w-full">
            <option value="USER">Utilisateur</option>
            <option value="ADMIN">Administrateur</option>
          </Select>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Expiration (jours)</label>
          <Input type="number" min={1} max={30} value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-full" />
        </div>
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Annuler</Button>
        <Button type="submit" loading={busy}>{busy ? "Génération…" : "Générer le lien"}</Button>
      </div>
    </form>
  );
}

function UserConfigDrawer({
  userId,
  currentUserId,
  onClose,
  onChanged,
}: {
  userId: string;
  currentUserId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [data, setData] = useState<UserDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<"ADMIN" | "USER">("USER");
  const [addGroupId, setAddGroupId] = useState("");
  const [addSpaceId, setAddSpaceId] = useState("");
  const [addSpaceRole, setAddSpaceRole] = useState<"MANAGER" | "MEMBER" | "VIEWER">("MEMBER");
  const [addProjectId, setAddProjectId] = useState("");
  const [addProjectRole, setAddProjectRole] = useState<"MANAGER" | "MEMBER" | "VIEWER">("MEMBER");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/admin/users/${userId}`, { cache: "no-store" });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error || "Impossible de charger l’utilisateur");
      setData(json as UserDetailPayload);
      setEditName(json.user.name);
      setEditRole(json.user.role);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [userId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const runAction = async (fn: () => Promise<void>, okText: string) => {
    setBusy(true);
    try {
      await fn();
      await load();
      onChanged();
      toast.success(okText);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === "undefined") return null;

  const isSelf = userId === currentUserId;
  const availableGroups = data ? data.catalog.groups.filter((g) => !data.groups.some((ug) => ug.id === g.id)) : [];
  const availableSpaces = data ? data.catalog.spaces.filter((s) => !data.spaceAccesses.some((sa) => sa.spaceId === s.id && sa.directRole)) : [];
  const availableProjects = data ? data.catalog.projects.filter((p) => !data.projectAccesses.some((pa) => pa.projectId === p.id && pa.directRole)) : [];

  return createPortal(
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label="Configuration utilisateur">
      <button type="button" aria-label="Fermer le panneau" onClick={onClose} className="absolute inset-0 bg-black/45 backdrop-blur-[1px]" />
      <aside className="absolute inset-y-0 right-0 flex h-dvh w-full max-w-xl flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {data ? data.user.name : "Configuration utilisateur"}
            </h2>
            {data && <p className="text-xs text-zinc-500 dark:text-zinc-400">{data.user.email}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {loading && !data ? (
            <p className="py-10 text-center text-xs text-zinc-400">Chargement…</p>
          ) : data && (
            <>
              {/* 1. Identité & Rôle global */}
              <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Identité &amp; rôle global</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-xs text-zinc-600 dark:text-zinc-300">Nom affiché</label>
                    <Input value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full text-xs" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-zinc-600 dark:text-zinc-300">Rôle global</label>
                    <Select
                      value={editRole}
                      disabled={isSelf}
                      onChange={(e) => setEditRole(e.target.value as "ADMIN" | "USER")}
                      className="w-full text-xs"
                    >
                      <option value="USER">Utilisateur</option>
                      <option value="ADMIN">Administrateur</option>
                    </Select>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    loading={busy}
                    disabled={!editName.trim()}
                    onClick={() => void runAction(
                      () => api(`/api/admin/users/${userId}`, "PATCH", {
                        name: editName.trim(),
                        ...(isSelf ? {} : { role: editRole }),
                      }),
                      "Identité mise à jour.",
                    )}
                  >
                    Enregistrer
                  </Button>
                  {!isSelf && (
                    <Button
                      type="button"
                      size="sm"
                      variant={data.user.disabled ? "outline" : "destructive"}
                      disabled={busy}
                      onClick={() => void runAction(
                        () => api(`/api/admin/users/${userId}`, "PATCH", { disabled: !data.user.disabled }),
                        data.user.disabled ? "Compte réactivé." : "Compte désactivé et sessions purgées.",
                      )}
                    >
                      {data.user.disabled ? "Réactiver le compte" : "Désactiver le compte"}
                    </Button>
                  )}
                </div>
              </section>

              {/* 2. Groupes */}
              <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="flex items-center gap-2">
                  <UsersRound size={14} className="text-zinc-500" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Groupes ({data.groups.length})</h3>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {data.groups.map((g) => (
                    <span key={g.id} className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                      {g.name}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runAction(
                          () => api(`/api/admin/groups/${g.id}/members?userId=${encodeURIComponent(userId)}`, "DELETE"),
                          `Retiré du groupe ${g.name}.`,
                        )}
                        aria-label={`Retirer du groupe ${g.name}`}
                        className="rounded-full p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  {!data.groups.length && <p className="text-xs text-zinc-400">Aucun groupe attribué.</p>}
                </div>
                {availableGroups.length > 0 && !data.user.disabled && (
                  <div className="flex items-center gap-2 pt-1">
                    <Select value={addGroupId} onChange={(e) => setAddGroupId(e.target.value)} className="flex-1 text-xs" aria-label="Ajouter à un groupe">
                      <option value="">Ajouter à un groupe…</option>
                      {availableGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!addGroupId || busy}
                      onClick={() => void runAction(async () => {
                        await api(`/api/admin/groups/${addGroupId}/members`, "POST", { userId });
                        setAddGroupId("");
                      }, "Utilisateur ajouté au groupe.")}
                    >
                      <Plus size={13} /> Ajouter
                    </Button>
                  </div>
                )}
              </section>

              {/* 3. Accès Espaces */}
              <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Accès Espaces ({data.spaceAccesses.length})
                </h3>
                <ul className="space-y-2">
                  {data.spaceAccesses.map((sa) => (
                    <li key={sa.spaceId} className="rounded-md bg-zinc-50 p-2.5 dark:bg-zinc-800/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">{sa.spaceName}</p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {sa.sources.map((src, idx) => (
                              <SourceBadge key={idx} source={src} />
                            ))}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-zinc-200/80 px-2 py-0.5 text-[11px] font-medium text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                            {ROLE_LABELS[sa.effectiveRole]}
                          </span>
                          {sa.directRole && (
                            <>
                              <Select
                                value={sa.directRole}
                                disabled={busy}
                                aria-label={`Rôle direct sur l'espace ${sa.spaceName}`}
                                onChange={(e) => void runAction(
                                  () => api(`/api/spaces/${sa.spaceId}/members`, "PATCH", { userId, role: e.target.value }),
                                  "Rôle direct mis à jour.",
                                )}
                                className="h-7 text-[11px]"
                              >
                                {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                              </Select>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void runAction(
                                  () => api(`/api/spaces/${sa.spaceId}/members?userId=${encodeURIComponent(userId)}`, "DELETE"),
                                  "Accès direct retiré de l'espace.",
                                )}
                                className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700"
                                title="Retirer l'accès direct"
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                  {!data.spaceAccesses.length && <li className="text-xs text-zinc-400">Aucun accès à un espace.</li>}
                </ul>
                {availableSpaces.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Select value={addSpaceId} onChange={(e) => setAddSpaceId(e.target.value)} className="min-w-[140px] flex-1 text-xs" aria-label="Ajouter à un espace">
                      <option value="">Ajouter un accès direct à un espace…</option>
                      {availableSpaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </Select>
                    <Select value={addSpaceRole} onChange={(e) => setAddSpaceRole(e.target.value as "MANAGER" | "MEMBER" | "VIEWER")} className="text-xs" aria-label="Rôle espace">
                      {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!addSpaceId || busy}
                      onClick={() => void runAction(async () => {
                        await api(`/api/spaces/${addSpaceId}/members`, "POST", { email: data.user.email, role: addSpaceRole });
                        setAddSpaceId("");
                      }, "Accès direct à l'espace ajouté.")}
                    >
                      <Plus size={13} /> Ajouter
                    </Button>
                  </div>
                )}
              </section>

              {/* 4. Accès Projets */}
              <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Accès Projets ({data.projectAccesses.length})
                </h3>
                <ul className="space-y-2">
                  {data.projectAccesses.map((pa) => (
                    <li key={pa.projectId} className="rounded-md bg-zinc-50 p-2.5 dark:bg-zinc-800/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">
                            {pa.projectName} <span className="font-normal text-zinc-400">· {pa.spaceName}</span>
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {pa.sources.map((src, idx) => (
                              <SourceBadge key={idx} source={src} />
                            ))}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-zinc-200/80 px-2 py-0.5 text-[11px] font-medium text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                            {ROLE_LABELS[pa.effectiveRole]}
                          </span>
                          {pa.directRole && (
                            <>
                              <Select
                                value={pa.directRole}
                                disabled={busy}
                                aria-label={`Rôle direct sur le projet ${pa.projectName}`}
                                onChange={(e) => void runAction(
                                  () => api(`/api/projects/${pa.projectId}/members`, "POST", { email: data.user.email, role: e.target.value }),
                                  "Rôle direct sur le projet mis à jour.",
                                )}
                                className="h-7 text-[11px]"
                              >
                                {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                              </Select>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void runAction(
                                  () => api(`/api/projects/${pa.projectId}/members?userId=${encodeURIComponent(userId)}`, "DELETE"),
                                  "Accès direct retiré du projet.",
                                )}
                                className="rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-red-600 dark:hover:bg-zinc-700"
                                title="Retirer l'accès direct"
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                  {!data.projectAccesses.length && <li className="text-xs text-zinc-400">Aucun accès à un projet.</li>}
                </ul>
                {availableProjects.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Select value={addProjectId} onChange={(e) => setAddProjectId(e.target.value)} className="min-w-[140px] flex-1 text-xs" aria-label="Ajouter à un projet">
                      <option value="">Ajouter un accès direct à un projet…</option>
                      {availableProjects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.spaceName})</option>)}
                    </Select>
                    <Select value={addProjectRole} onChange={(e) => setAddProjectRole(e.target.value as "MANAGER" | "MEMBER" | "VIEWER")} className="text-xs" aria-label="Rôle projet">
                      {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!addProjectId || busy}
                      onClick={() => void runAction(async () => {
                        await api(`/api/projects/${addProjectId}/members`, "POST", { email: data.user.email, role: addProjectRole });
                        setAddProjectId("");
                      }, "Accès direct au projet ajouté.")}
                    >
                      <Plus size={13} /> Ajouter
                    </Button>
                  </div>
                )}
              </section>

              {/* 5. Sécurité : réinitialisation mot de passe */}
              <section className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <KeyRound size={14} className="text-zinc-500" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Sécurité</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNewPassword(generatePassword())}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-950 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    <RefreshCw size={11} /> Générer un mot de passe
                  </button>
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  La réinitialisation déconnecte immédiatement toutes les sessions actives de cet utilisateur.
                </p>
                <div className="flex items-center gap-2">
                  <Input
                    type="text"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Nouveau mot de passe (8+ caractères)"
                    className="flex-1 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={busy}
                    disabled={newPassword.length < 8}
                    onClick={() => void runAction(async () => {
                      await api(`/api/admin/users/${userId}`, "POST", { newPassword });
                      setNewPassword("");
                    }, "Mot de passe réinitialisé et sessions purgées.")}
                  >
                    Réinitialiser
                  </Button>
                </div>
              </section>
            </>
          )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

function SourceBadge({ source }: { source: AccessSource }) {
  const tone =
    source.type === "DIRECT"
      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
      : source.type === "GROUP" || source.type === "SPACE_GROUP"
        ? "bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300"
        : source.type === "SPACE"
          ? "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"
          : "bg-zinc-200/70 text-zinc-600 dark:bg-zinc-700/70 dark:text-zinc-300";
  return (
    <span className={cn("inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium", tone)}>
      {source.label}
    </span>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[75] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Fermer" onClick={onClose} className="absolute inset-0 bg-black/45 backdrop-blur-[1px]" />
      <div className="relative w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
