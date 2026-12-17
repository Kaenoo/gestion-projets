"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ChevronLeft, ChevronRight, FolderKanban, Home, LayoutDashboard,
  LogOut, Plus, Search, Settings, Shield,
} from "lucide-react";
import { CommandPalette } from "./CommandPalette";
import { InboxButton } from "./InboxDrawer";
import { ThemeToggle } from "./ThemeToggle";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import type { ShellProject, ShellSpace } from "@/lib/shell-data";
import { cn } from "@/lib/utils";

export function AppShell({
  user,
  spaces,
  projects,
  initialCollapsed,
  children,
}: {
  user: { id: string; name: string; email: string; role: "ADMIN" | "USER"; hasAvatar: boolean };
  spaces: ShellSpace[];
  projects: ShellProject[];
  initialCollapsed: boolean;
  children: React.ReactNode;
}) {
  const [client] = useState(() => new QueryClient());
  const pathname = usePathname();
  const activeProjectId = /^\/projects\/([^/]+)/.exec(pathname)?.[1];

  // État initial lu côté serveur dans le cookie : aucun flash à l'hydratation ni lors des navigations.
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [animating, setAnimating] = useState(false);
  const [palette, setPalette] = useState(false);
  const [liveSpaces, setLiveSpaces] = useState<ShellSpace[]>(spaces);
  const [liveProjects, setLiveProjects] = useState<ShellProject[]>(projects);

  useEffect(() => { setLiveSpaces(spaces); }, [spaces]);
  useEffect(() => { setLiveProjects(projects); }, [projects]);

  // Synchronisation temps réel globale : met à jour la Sidebar et la palette dès qu'un projet/espace/accès change.
  useRealtimeSync({
    url: "/api/me/events",
    onSync: async (events, reason) => {
      const shouldRefreshShell =
        reason !== "event" || events.some((e) => e.type === "sidebar.updated");
      if (!shouldRefreshShell) return;
      try {
        const r = await fetch("/api/me/shell", { cache: "no-store" });
        if (!r.ok) return;
        const json = (await r.json()) as { spaces?: ShellSpace[]; projects?: ShellProject[] };
        if (Array.isArray(json.spaces)) setLiveSpaces(json.spaces);
        if (Array.isArray(json.projects)) setLiveProjects(json.projects);
        void client.invalidateQueries({ queryKey: ["me-shell"] });
      } catch {
        // Reconnexion silencieuse au prochain événement.
      }
    },
  });

  const toggleCollapse = useCallback(() => {
    setAnimating(true);
    setCollapsed((prev) => {
      const next = !prev;
      document.cookie = `sidebarCollapsed=${next ? "1" : "0"}; Path=/; Max-Age=31536000; SameSite=Lax`;
      return next;
    });
    window.setTimeout(() => setAnimating(false), 220);
  }, []);

  const openCreateTask = useCallback(() => {
    setPalette(true);
    window.setTimeout(() => window.dispatchEvent(new Event("app:palette-create")), 0);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target?.closest("input, textarea, select, [contenteditable='true']");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleCollapse();
        return;
      }
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        openCreateTask();
        return;
      }
      if (e.key === "Escape") setPalette(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCollapse, openCreateTask]);

  const linkClass = (active: boolean) =>
    cn(
      "group relative flex min-w-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors",
      active
        ? "bg-zinc-200/70 font-medium text-zinc-950 dark:bg-white/10 dark:text-white"
        : "font-normal text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100",
      collapsed && "justify-center px-0",
    );

  return (
    <QueryClientProvider client={client}>
      <div className="flex min-h-screen bg-[#f7f7f8] text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
        <aside
          className={cn(
            "sticky top-0 z-30 flex h-screen shrink-0 flex-col overflow-x-hidden border-r border-zinc-200/80 bg-white dark:border-zinc-800/80 dark:bg-zinc-950",
            animating && "transition-[width] duration-200 ease-out",
            collapsed ? "w-14" : "w-60",
          )}
        >
          <div className={cn("flex h-14 items-center border-b border-zinc-200/80 px-3 dark:border-zinc-800/80", collapsed && "justify-center px-2")}>
            {!collapsed && (
              <Link href="/" className="flex min-w-0 items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                <FolderKanban size={18} className="shrink-0 text-zinc-900 dark:text-zinc-100" />
                <span className="truncate text-sm tracking-tight">Gestion de projets</span>
              </Link>
            )}
            <button
              type="button"
              onClick={toggleCollapse}
              title={collapsed ? "Déployer (Ctrl+B)" : "Replier (Ctrl+B)"}
              aria-label={collapsed ? "Déployer la barre latérale" : "Replier la barre latérale"}
              className={cn(
                "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200",
                !collapsed && "ml-auto",
              )}
            >
              {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
          </div>

          <nav className="flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-2" aria-label="Navigation principale">
            <div className="space-y-0.5">
              <Link href="/" title={collapsed ? "Mon Espace" : undefined} className={linkClass(pathname === "/")}>
                <Home size={16} className="shrink-0" />
                {!collapsed && <span className="truncate">Mon Espace</span>}
              </Link>
              {user.role === "ADMIN" && (
                <Link href="/admin/users" title={collapsed ? "Administration" : undefined} className={linkClass(pathname.startsWith("/admin"))}>
                  <Shield size={16} className="shrink-0" />
                  {!collapsed && <span className="truncate">Administration</span>}
                </Link>
              )}
            </div>

            <div className="min-w-0">
              {!collapsed && (
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                  Espaces &amp; Projets
                </p>
              )}
              <div className="space-y-2">
                {liveSpaces.map((space) => (
                  <div key={space.id} className="min-w-0 space-y-0.5">
                    {!collapsed && (
                      <p className="truncate px-2.5 py-0.5 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                        {space.name}
                      </p>
                    )}
                    {space.projects.map((project) => (
                      <Link
                        key={project.id}
                        href={`/projects/${project.id}`}
                        title={collapsed ? project.name : undefined}
                        className={linkClass(activeProjectId === project.id)}
                      >
                        <LayoutDashboard size={15} className="shrink-0" />
                        {!collapsed && <span className="truncate">{project.name}</span>}
                      </Link>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </nav>

          <div className="space-y-0.5 border-t border-zinc-200/80 p-2 dark:border-zinc-800/80">
            <Link href="/parametres" title={collapsed ? "Paramètres" : undefined} className={linkClass(pathname.startsWith("/parametres"))}>
              <Settings size={16} className="shrink-0" />
              {!collapsed && <span className="truncate">Paramètres</span>}
            </Link>
            <form action="/api/auth/logout" method="post">
              <button type="submit" title={collapsed ? "Se déconnecter" : undefined} className={cn(linkClass(false), "w-full")}>
                <LogOut size={16} className="shrink-0" />
                {!collapsed && <span className="truncate">Se déconnecter</span>}
              </button>
            </form>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-zinc-200/80 bg-white/95 px-4 backdrop-blur dark:border-zinc-800/80 dark:bg-zinc-950/95">
            <button
              type="button"
              onClick={() => setPalette(true)}
              aria-label="Ouvrir la palette de commandes"
              className="flex h-8 w-56 items-center gap-2 rounded-md border border-zinc-200 bg-zinc-50/80 px-3 text-xs text-zinc-500 transition-colors hover:border-zinc-300 hover:bg-zinc-100/70 sm:w-72 md:w-80 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/80"
            >
              <Search size={14} className="shrink-0" />
              <span className="flex-1 truncate text-left">Rechercher une tâche, un projet…</span>
              <kbd className="hidden rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 sm:inline dark:border-zinc-700 dark:bg-zinc-950">
                Ctrl K
              </kbd>
            </button>

            <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
              {liveProjects.length > 0 && (
                <button
                  type="button"
                  onClick={openCreateTask}
                  title="Nouvelle tâche (touche C)"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
                >
                  <Plus size={14} />
                  <span className="hidden sm:inline">Nouvelle tâche</span>
                  <kbd className="hidden rounded border border-zinc-200 px-1 font-mono text-[10px] text-zinc-400 lg:inline dark:border-zinc-700">
                    C
                  </kbd>
                </button>
              )}
              <InboxButton />
              <ThemeToggle />
              <Link
                href="/parametres"
                title={user.name}
                className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                {user.hasAvatar ? (
                  <img
                    src="/api/me/avatar"
                    alt={user.name}
                    className="h-7 w-7 rounded-full border border-zinc-200 object-cover dark:border-zinc-700"
                  />
                ) : (
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-zinc-200 text-[11px] font-semibold text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                    {user.name.slice(0, 2).toUpperCase()}
                  </span>
                )}
              </Link>
            </div>
          </header>
          <main className="min-w-0 flex-1 p-4 lg:p-6">{children}</main>
        </div>

        <CommandPalette
          open={palette}
          onClose={() => setPalette(false)}
          projects={liveProjects}
          currentProjectId={activeProjectId}
        />
      </div>
    </QueryClientProvider>
  );
}
