"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AtSign, Bell, Check, CheckCheck, Clock, MessageSquare, Repeat, UserPlus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";

type Filter = "all" | "unread" | "mentions" | "assigned";

type NotificationItem = {
  id: string;
  type: string;
  taskId: string | null;
  projectId: string | null;
  message: string;
  readAt: string | null;
  createdAt: string;
  task: { id: string; number: number; title: string; projectName: string } | null;
};

const TYPE_META: Record<string, { label: string; icon: React.ComponentType<{ size?: number; className?: string }> }> = {
  ASSIGNED: { label: "Assignation", icon: UserPlus },
  MENTION: { label: "Mention", icon: AtSign },
  COMMENT: { label: "Commentaire", icon: MessageSquare },
  STATUS_CHANGED: { label: "Statut", icon: Repeat },
  DUE_SOON: { label: "Échéance", icon: Clock },
};

export function InboxButton() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);

  const { data } = useQuery({
    queryKey: ["inbox", "all"],
    queryFn: async () => {
      const r = await fetch("/api/me/notifications?filter=all", { cache: "no-store" });
      if (!r.ok) return { notifications: [], unreadCount: 0 };
      return (await r.json()) as { notifications: NotificationItem[]; unreadCount: number };
    },
    refetchInterval: 60_000,
  });

  useRealtimeSync({
    url: "/api/me/events",
    onSync: (events, reason) => {
      if (reason !== "event" || events.some((e) => e.type === "notification.updated")) {
        void qc.invalidateQueries({ queryKey: ["inbox"] });
      }
    },
  });

  const unread = data?.unreadCount ?? 0;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={unread > 0 ? `Boîte de réception (${unread} non lues)` : "Boîte de réception"}
        title="Notifications"
        className="relative inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
      >
        <Bell size={16} />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-4 text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <InboxDrawer onClose={() => setOpen(false)} />,
        document.body,
      )}
    </>
  );
}

function InboxDrawer({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const { data, isLoading } = useQuery({
    queryKey: ["inbox", filter],
    queryFn: async () => {
      const r = await fetch(`/api/me/notifications?filter=${filter}`, { cache: "no-store" });
      if (!r.ok) return { notifications: [], unreadCount: 0 };
      return (await r.json()) as { notifications: NotificationItem[]; unreadCount: number };
    },
  });

  const markRead = useMutation({
    mutationFn: async (payload: { id: string } | { all: true }) => {
      await fetch("/api/me/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify(payload),
      });
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ["inbox"] }),
  });

  const items = data?.notifications ?? [];
  const unreadCount = data?.unreadCount ?? 0;

  const openTask = (n: NotificationItem) => {
    if (!n.readAt) markRead.mutate({ id: n.id });
    if (n.projectId && n.taskId) {
      onClose();
      window.dispatchEvent(new CustomEvent("app:open-task", { detail: { projectId: n.projectId, taskId: n.taskId } }));
      router.push(`/projects/${n.projectId}?tache=${n.taskId}`);
    }
  };

  const tabs: { id: Filter; label: string }[] = [
    { id: "all", label: "Toutes" },
    { id: "unread", label: "Non lues" },
    { id: "mentions", label: "Mentions" },
    { id: "assigned", label: "Assignations" },
  ];

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Boîte de réception">
      <button
        type="button"
        aria-label="Fermer la boîte de réception"
        onClick={onClose}
        className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
      />
      <aside className="fixed right-0 top-0 z-50 flex h-dvh w-full max-w-md flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <header className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <Bell size={16} className="text-zinc-700 dark:text-zinc-300" />
            <h2 className="font-semibold text-zinc-900 dark:text-zinc-100">Notifications</h2>
            {unreadCount > 0 && (
              <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[11px] font-medium text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                {unreadCount}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {unreadCount > 0 && (
              <button
                type="button"
                disabled={markRead.isPending}
                onClick={() => markRead.mutate({ all: true })}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <CheckCheck size={14} /> Tout marquer comme lu
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="flex gap-1 border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs transition-colors",
                filter === t.id
                  ? "bg-zinc-200/70 font-medium text-zinc-950 dark:bg-white/10 dark:text-white"
                  : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800">
          {isLoading && <p className="p-6 text-center text-xs text-zinc-400">Chargement…</p>}
          {!isLoading && items.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-2 p-10 text-center text-zinc-400">
              <CheckCheck size={22} className="text-emerald-500" />
              <p className="text-xs">Aucune notification dans cet onglet.</p>
            </div>
          )}
          {items.map((n) => {
            const meta = TYPE_META[n.type] ?? { label: "Notification", icon: Bell };
            const Icon = meta.icon;
            return (
              <div
                key={n.id}
                className={cn(
                  "flex items-start gap-3 px-4 py-3 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/50",
                  !n.readAt && "bg-zinc-50/90 dark:bg-white/[0.03]",
                )}
              >
                <span className={cn(
                  "mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                  !n.readAt
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                    : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400",
                )}>
                  <Icon size={14} />
                </span>
                <button
                  type="button"
                  onClick={() => openTask(n)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{meta.label}</span>
                    {n.task && (
                      <span className="truncate text-[11px] text-zinc-400">· {n.task.projectName}</span>
                    )}
                    <span className="ml-auto shrink-0 text-[10px] text-zinc-400">{relativeTime(n.createdAt)}</span>
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">{n.message}</p>
                </button>
                {!n.readAt && (
                  <button
                    type="button"
                    aria-label="Marquer comme lu"
                    title="Marquer comme lu"
                    onClick={() => markRead.mutate({ id: n.id })}
                    className="mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"
                  >
                    <Check size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

function relativeTime(iso: string): string {
  const diff = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diff < 1) return "à l'instant";
  if (diff < 60) return `${diff} min`;
  const h = Math.floor(diff / 60);
  if (h < 24) return `${h} h`;
  return `${Math.floor(h / 24)} j`;
}
