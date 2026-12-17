"use client";

import { useEffect, useRef, useState } from "react";
import type { RealtimeEvent } from "@/lib/events";
import { computeReconnectDelayMs, parseRealtimeEvent } from "@/lib/realtime-utils";

export type RealtimeStatus = "connecting" | "connected" | "reconnecting";
export type SyncReason = "event" | "reconnect" | "visibility" | "online";

export type UseRealtimeSyncOptions = {
  /** URL SSE à écouter (null ou vide désactive la connexion). */
  url: string | null;
  /** Permet d'activer/désactiver dynamiquement l'abonnement. */
  enabled?: boolean;
  /** Délai de regroupement (debounce) des rafales d'événements en ms (défaut : 200 ms). */
  debounceMs?: number;
  /**
   * Met en file d'attente les rafraîchissements (ex. pendant un drag-and-drop).
   * Dès que `paused` repasse à `false`, la synchronisation en attente s'exécute.
   */
  paused?: boolean;
  /** Callback immédiat (non debouncé) à la réception de chaque événement typé. */
  onEvent?: (event: RealtimeEvent) => void;
  /** Callback debouncé de synchronisation des données (reçoit le lot d'événements et la cause). */
  onSync: (events: RealtimeEvent[], reason: SyncReason) => void;
};

type Subscriber = {
  onStatus: (status: RealtimeStatus) => void;
  onRawEvent: (event: RealtimeEvent) => void;
  onResync: (reason: Exclude<SyncReason, "event">) => void;
};

type SharedChannel = {
  url: string;
  subscribers: Set<Subscriber>;
  status: RealtimeStatus;
  es: EventSource | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  attempt: number;
  hasConnectedOnce: boolean;
  handleVisibility: () => void;
  handleOnline: () => void;
  dispose: () => void;
};

/**
 * Pool partagé par URL : plusieurs composants (ex. Board + TaskPanel + ProjectWorkspace,
 * ou AppShell + InboxDrawer + MonEspace) partagent une unique connexion EventSource par canal.
 * Évite toute saturation de la limite de 6 connexions HTTP/1.1 par onglet.
 */
const sharedChannels = new Map<string, SharedChannel>();

function acquireChannel(url: string, sub: Subscriber): () => void {
  let channel = sharedChannels.get(url);

  if (!channel) {
    const subscribers = new Set<Subscriber>();

    const setStatus = (next: RealtimeStatus) => {
      if (!channel) return;
      channel.status = next;
      for (const s of subscribers) s.onStatus(next);
    };

    const closeSource = () => {
      if (!channel) return;
      if (channel.es) {
        channel.es.close();
        channel.es = null;
      }
    };

    const connect = () => {
      if (!channel) return;
      closeSource();
      if (channel.reconnectTimer) {
        clearTimeout(channel.reconnectTimer);
        channel.reconnectTimer = null;
      }
      setStatus(channel.hasConnectedOnce ? "reconnecting" : "connecting");

      const source = new EventSource(url);
      channel.es = source;

      source.onopen = () => {
        if (!channel || channel.es !== source) return;
        const wasReconnect = channel.hasConnectedOnce;
        channel.hasConnectedOnce = true;
        channel.attempt = 0;
        setStatus("connected");
        if (wasReconnect) {
          for (const s of subscribers) s.onResync("reconnect");
        }
      };

      const handleRealtime = (ev: MessageEvent<string>) => {
        if (!channel || channel.es !== source) return;
        const parsed = parseRealtimeEvent(ev.data);
        if (!parsed) return;
        for (const s of subscribers) s.onRawEvent(parsed);
      };

      source.addEventListener("realtime", handleRealtime as EventListener);

      source.onerror = () => {
        if (!channel || channel.es !== source) return;
        closeSource();
        channel.attempt += 1;
        setStatus("reconnecting");
        const delay = computeReconnectDelayMs(channel.attempt, Math.random());
        channel.reconnectTimer = setTimeout(() => {
          if (!channel) return;
          channel.reconnectTimer = null;
          connect();
        }, delay);
      };
    };

    const handleVisibility = () => {
      if (!channel || document.visibilityState !== "visible") return;
      if (!channel.es || channel.es.readyState === EventSource.CLOSED) {
        channel.attempt = 0;
        connect();
      }
      for (const s of subscribers) s.onResync("visibility");
    };

    const handleOnline = () => {
      if (!channel) return;
      channel.attempt = 0;
      connect();
      for (const s of subscribers) s.onResync("online");
    };

    channel = {
      url,
      subscribers,
      status: "connecting",
      es: null,
      reconnectTimer: null,
      attempt: 0,
      hasConnectedOnce: false,
      handleVisibility,
      handleOnline,
      dispose: () => {
        if (channel?.reconnectTimer) clearTimeout(channel.reconnectTimer);
        closeSource();
        document.removeEventListener("visibilitychange", handleVisibility);
        window.removeEventListener("online", handleOnline);
        sharedChannels.delete(url);
      },
    };

    sharedChannels.set(url, channel);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);
    connect();
  }

  channel.subscribers.add(sub);
  sub.onStatus(channel.status);

  return () => {
    const ch = sharedChannels.get(url);
    if (!ch) return;
    ch.subscribers.delete(sub);
    if (ch.subscribers.size === 0) {
      ch.dispose();
    }
  };
}

/**
 * Hook centralisé d'abonnement SSE temps réel :
 * - Mutualise la connexion EventSource par URL (max 1 flux projet + 1 flux utilisateur par onglet)
 * - Reconnexion automatique à backoff progressif (1s -> 30s)
 * - Resynchronisation automatique sur `visibilitychange` (retour d'onglet/veille) et `online`
 * - Debounce léger (200 ms) anti-rafale
 * - Mise en file d'attente transparente lorsque `paused` est vrai (ex. drag-and-drop)
 */
export function useRealtimeSync({
  url,
  enabled = true,
  debounceMs = 200,
  paused = false,
  onEvent,
  onSync,
}: UseRealtimeSyncOptions): { status: RealtimeStatus } {
  const [status, setStatus] = useState<RealtimeStatus>("connecting");

  const onEventRef = useRef(onEvent);
  const onSyncRef = useRef(onSync);
  const pausedRef = useRef(paused);
  const debounceMsRef = useRef(debounceMs);

  onEventRef.current = onEvent;
  onSyncRef.current = onSync;
  pausedRef.current = paused;
  debounceMsRef.current = debounceMs;

  const pendingEventsRef = useRef<RealtimeEvent[]>([]);
  const pendingReasonRef = useRef<SyncReason | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushRef = useRef<() => void>(() => {});

  // Vide immédiatement la file dès que `paused` repasse à false (fin de drag-and-drop).
  useEffect(() => {
    if (!paused && pendingReasonRef.current !== null) {
      flushRef.current();
    }
  }, [paused]);

  useEffect(() => {
    if (!enabled || !url || typeof EventSource === "undefined") return;

    let disposed = false;

    const clearDebounce = () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };

    const flush = () => {
      clearDebounce();
      if (disposed || pausedRef.current) return;
      const reason = pendingReasonRef.current;
      if (!reason) return;
      const batch = pendingEventsRef.current;
      pendingEventsRef.current = [];
      pendingReasonRef.current = null;
      onSyncRef.current(batch, reason);
    };
    flushRef.current = flush;

    const scheduleSync = (event: RealtimeEvent | null, reason: SyncReason) => {
      if (disposed) return;
      if (event) pendingEventsRef.current.push(event);
      pendingReasonRef.current = pendingReasonRef.current ?? reason;
      if (pausedRef.current) return;
      clearDebounce();
      debounceTimerRef.current = setTimeout(flush, debounceMsRef.current);
    };

    const unsubscribe = acquireChannel(url, {
      onStatus: (next) => {
        if (!disposed) setStatus(next);
      },
      onRawEvent: (event) => {
        if (disposed) return;
        onEventRef.current?.(event);
        scheduleSync(event, "event");
      },
      onResync: (reason) => {
        if (disposed) return;
        scheduleSync(null, reason);
      },
    });

    return () => {
      disposed = true;
      clearDebounce();
      unsubscribe();
      pendingEventsRef.current = [];
      pendingReasonRef.current = null;
    };
  }, [url, enabled]);

  return { status };
}
