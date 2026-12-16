"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Monitor, Moon, Palette, Sun, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/ToastProvider";
import { cn } from "@/lib/utils";

type PrefRow = {
  type: string;
  label: string;
  description: string;
  inApp: boolean;
  email: boolean;
};

type Tab = "profil" | "apparence" | "notifications";
type ThemeChoice = "light" | "dark" | "system";
type DefaultView = "apercu" | "kanban" | "liste" | "gantt";

const TABS: { id: Tab; label: string; hint: string; icon: typeof UserRound }[] = [
  { id: "profil", label: "Profil & Sécurité", hint: "Identité, avatar et mot de passe", icon: UserRound },
  { id: "apparence", label: "Apparence & Interface", hint: "Thème et préférences d’affichage", icon: Palette },
  { id: "notifications", label: "Notifications", hint: "Boîte de réception et e-mails", icon: Bell },
];

export function SettingsClient({
  initialName,
  email,
  hasAvatar,
  initialPrefs,
  initialSidebarCollapsed,
}: {
  initialName: string;
  email: string;
  hasAvatar: boolean;
  initialPrefs: PrefRow[];
  initialSidebarCollapsed: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("profil");
  const [name, setName] = useState(initialName);
  const [savingName, setSavingName] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [prefs, setPrefs] = useState<PrefRow[]>(initialPrefs);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>("system");
  const [defaultView, setDefaultView] = useState<DefaultView>("kanban");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(initialSidebarCollapsed);

  useEffect(() => {
    const syncTheme = () => {
      try {
        const stored = localStorage.getItem("theme");
        if (stored === "dark" || stored === "light") setTheme(stored);
        else setTheme("system");
      } catch {}
    };
    syncTheme();
    try {
      const v = localStorage.getItem("default_project_view");
      if (v === "apercu" || v === "kanban" || v === "liste" || v === "gantt") setDefaultView(v);
    } catch {}
    window.addEventListener("theme-change", syncTheme);
    return () => window.removeEventListener("theme-change", syncTheme);
  }, []);

  const applyTheme = (choice: ThemeChoice) => {
    setTheme(choice);
    try {
      if (choice === "system") {
        localStorage.removeItem("theme");
        const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
        document.documentElement.classList.toggle("dark", prefersDark);
      } else {
        localStorage.setItem("theme", choice);
        document.documentElement.classList.toggle("dark", choice === "dark");
      }
    } catch {}
    window.dispatchEvent(new Event("theme-change"));
    toast.success("Thème mis à jour.");
  };

  const applyDefaultView = (v: DefaultView) => {
    setDefaultView(v);
    try { localStorage.setItem("default_project_view", v); } catch {}
    toast.success("Vue projet par défaut enregistrée.");
  };

  const toggleSidebarDefault = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    document.cookie = `sidebar_collapsed=${next ? "1" : "0"}; Path=/; Max-Age=31536000; SameSite=Lax`;
    toast.success("Préférence de barre latérale enregistrée.");
    router.refresh();
  };

  const togglePref = async (type: string, channel: "inApp" | "email") => {
    const previous = prefs;
    const next = prefs.map((p) => (p.type === type ? { ...p, [channel]: !p[channel] } : p));
    setPrefs(next);
    setSavingPrefs(true);
    try {
      const r = await fetch("/api/me/notification-prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify({
          prefs: next.map((p) => ({ type: p.type, inApp: p.inApp, email: p.email })),
        }),
      });
      if (!r.ok) throw new Error("Impossible d’enregistrer les préférences");
      toast.success("Préférences de notifications enregistrées.");
    } catch (err) {
      setPrefs(previous);
      toast.error((err as Error).message);
    } finally {
      setSavingPrefs(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 md:flex-row md:items-start">
      <nav aria-label="Sections des paramètres" className="flex shrink-0 gap-1 overflow-x-auto md:w-56 md:flex-col">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-start gap-2.5 rounded-md px-3 py-2 text-left text-sm whitespace-nowrap transition-colors",
                active
                  ? "bg-zinc-200/70 font-medium text-zinc-950 dark:bg-white/10 dark:text-white"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100",
              )}
            >
              <Icon size={16} className="mt-0.5 shrink-0 opacity-80" />
              <span className="min-w-0">
                <span className="block font-medium leading-tight">{t.label}</span>
                <span className="block text-xs font-normal text-zinc-500 dark:text-zinc-400">{t.hint}</span>
              </span>
            </button>
          );
        })}
      </nav>

      <div className="min-w-0 flex-1 space-y-5">
        {tab === "profil" && (
          <div className="space-y-5">
            <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Identité</h2>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Votre nom affiché et votre avatar local sont visibles par vos collaborateurs.
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-4">
                {hasAvatar ? (
                  <img alt="Votre avatar" src="/api/me/avatar" className="h-14 w-14 rounded-full border border-zinc-200 object-cover dark:border-zinc-700" />
                ) : (
                  <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-zinc-200 text-base font-semibold text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                    {name.slice(0, 2).toUpperCase()}
                  </span>
                )}
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setSavingAvatar(true);
                    const d = new FormData(e.currentTarget);
                    try {
                      const r = await fetch("/api/me/avatar", { method: "POST", headers: { Origin: window.location.origin }, body: d });
                      if (!r.ok) throw new Error((await r.json()).error || "Erreur");
                      toast.success("Avatar enregistré.");
                      router.refresh();
                    } catch (err) {
                      toast.error((err as Error).message);
                    } finally {
                      setSavingAvatar(false);
                    }
                  }}
                >
                  <input name="avatar" type="file" accept="image/png,image/jpeg,image/webp,image/gif" required className="text-xs" />
                  <Button type="submit" size="sm" variant="outline" loading={savingAvatar}>
                    Mettre à jour l’avatar
                  </Button>
                </form>
              </div>
              <p className="mt-2 text-[11px] text-zinc-400">PNG, JPEG, WebP ou GIF · 2 Mo maximum.</p>

              <form
                className="mt-5 grid gap-3 border-t border-zinc-100 pt-4 sm:grid-cols-2 dark:border-zinc-800"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!name.trim()) return;
                  setSavingName(true);
                  try {
                    const r = await fetch("/api/me/profile", {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json", Origin: window.location.origin },
                      body: JSON.stringify({ name: name.trim() }),
                    });
                    const json = await r.json().catch(() => ({}));
                    if (!r.ok) throw new Error(json.error || "Erreur");
                    toast.success("Nom affiché enregistré.");
                    router.refresh();
                  } catch (err) {
                    toast.error((err as Error).message);
                  } finally {
                    setSavingName(false);
                  }
                }}
              >
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Nom affiché</label>
                  <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required className="w-full text-xs" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Adresse e-mail</label>
                  <Input value={email} disabled className="w-full text-xs opacity-70" />
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" size="sm" loading={savingName} disabled={!name.trim() || name.trim() === initialName}>
                    {savingName ? "Enregistrement…" : "Enregistrer le nom"}
                  </Button>
                </div>
              </form>
            </section>

            <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Sécurité &amp; mot de passe</h2>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Saisissez votre mot de passe actuel pour définir un nouveau mot de passe (8 caractères minimum).
              </p>
              <form
                className="mt-4 flex max-w-md flex-col gap-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSavingPassword(true);
                  const f = e.currentTarget;
                  const d = new FormData(f);
                  try {
                    const r = await fetch("/api/me/password", {
                      method: "POST",
                      headers: { "Content-Type": "application/json", Origin: window.location.origin },
                      body: JSON.stringify({ currentPassword: d.get("currentPassword"), newPassword: d.get("newPassword") }),
                    });
                    if (!r.ok) throw new Error((await r.json()).error || "Erreur");
                    toast.success("Mot de passe modifié.");
                    f.reset();
                  } catch (err) {
                    toast.error((err as Error).message);
                  } finally {
                    setSavingPassword(false);
                  }
                }}
              >
                <Input name="currentPassword" type="password" placeholder="Mot de passe actuel" required />
                <Input name="newPassword" type="password" placeholder="Nouveau mot de passe (8+ caractères)" minLength={8} required />
                <div>
                  <Button type="submit" size="sm" loading={savingPassword}>
                    Modifier le mot de passe
                  </Button>
                </div>
              </form>
            </section>
          </div>
        )}

        {tab === "apparence" && (
          <div className="space-y-5">
            <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Thème de l’interface</h2>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Synchronisé avec le bouton rapide en haut à droite de la barre supérieure.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {([
                  { id: "light", label: "Clair", desc: "Fond lumineux sobre", icon: Sun },
                  { id: "dark", label: "Sombre", desc: "Confort basse luminosité", icon: Moon },
                  { id: "system", label: "Système", desc: "Suit votre appareil", icon: Monitor },
                ] as const).map((item) => {
                  const Icon = item.icon;
                  const active = theme === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => applyTheme(item.id)}
                      className={cn(
                        "flex flex-col items-start gap-1.5 rounded-lg border p-3.5 text-left transition-colors",
                        active
                          ? "border-zinc-900 bg-zinc-100/80 text-zinc-950 dark:border-zinc-200 dark:bg-white/10 dark:text-white"
                          : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800/60",
                      )}
                    >
                      <Icon size={16} className={active ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-400"} />
                      <span className="text-sm font-medium">{item.label}</span>
                      <span className="text-xs text-zinc-500 dark:text-zinc-400">{item.desc}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Préférences d’espace de travail</h2>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Ces préférences sont enregistrées localement dans votre navigateur.
              </p>

              <div className="mt-4 divide-y divide-zinc-100 dark:divide-zinc-800">
                <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">Vue projet par défaut</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Vue ouverte automatiquement lorsque vous accédez à un projet.</p>
                  </div>
                  <Select
                    aria-label="Vue projet par défaut"
                    value={defaultView}
                    onChange={(e) => applyDefaultView(e.target.value as DefaultView)}
                    className="w-36 text-xs"
                  >
                    <option value="apercu">Aperçu</option>
                    <option value="kanban">Kanban</option>
                    <option value="liste">Liste</option>
                    <option value="gantt">Gantt</option>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">Barre latérale repliée par défaut</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Maximise l’espace horizontal pour le Kanban, la Liste et le Gantt (raccourci Ctrl+B).</p>
                  </div>
                  <Switch
                    checked={sidebarCollapsed}
                    aria-label="Barre latérale repliée par défaut"
                    onClick={toggleSidebarDefault}
                  />
                </div>
              </div>
            </section>
          </div>
        )}

        {tab === "notifications" && (
          <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none" aria-labelledby="notif-prefs">
            <div className="mb-1 flex items-center gap-2">
              <Bell size={16} className="text-zinc-600 dark:text-zinc-400" />
              <h2 id="notif-prefs" className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Préférences de notifications</h2>
            </div>
            <p className="mb-4 text-xs text-zinc-500 dark:text-zinc-400">
              Choisissez indépendamment les alertes dans la boîte de réception (In-app) et par e-mail (si le serveur SMTP interne est activé).
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    <th className="pb-2 font-medium">Événement</th>
                    <th className="w-24 pb-2 text-center font-medium">In-app</th>
                    <th className="w-24 pb-2 text-center font-medium">E-mail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {prefs.map((p) => (
                    <tr key={p.type}>
                      <td className="py-3 pr-3">
                        <p className="font-medium text-zinc-800 dark:text-zinc-100">{p.label}</p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{p.description}</p>
                      </td>
                      <td className="py-3 text-center">
                        <Switch
                          checked={p.inApp}
                          disabled={savingPrefs}
                          aria-label={`${p.label} — In-app`}
                          onClick={() => void togglePref(p.type, "inApp")}
                        />
                      </td>
                      <td className="py-3 text-center">
                        <Switch
                          checked={p.email}
                          disabled={savingPrefs}
                          aria-label={`${p.label} — E-mail`}
                          onClick={() => void togglePref(p.type, "email")}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
