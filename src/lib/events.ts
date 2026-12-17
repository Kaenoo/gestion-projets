import { EventEmitter } from "node:events";

/**
 * Bus temps réel SSE unifié (singleton globalThis, comme Prisma) :
 * - Garantit un unique EventEmitter partagé entre toutes les routes API Next.js
 * - Émet des événements typés (type, projectId, taskId, actorId, actorName, timestamp)
 * - Gère proprement le cycle de vie SSE (heartbeat 22s, abort + cancel, zéro fuite de listeners)
 */

export type ProjectEventType =
  | "task.created"
  | "task.updated"
  | "task.moved"
  | "task.archived"
  | "task.restored"
  | "task.deleted"
  | "task.bulk_archived"
  | "task.bulk_deleted"
  | "task.duplicated"
  | "subtask.created"
  | "checklist.updated"
  | "comment.created"
  | "attachment.created"
  | "attachment.deleted"
  | "dependency.updated"
  | "time.updated"
  | "status.updated"
  | "tag.updated"
  | "epic.updated"
  | "milestone.updated"
  | "field.updated"
  | "template.updated"
  | "project.updated"
  | "project.deleted"
  | "project.members_updated";

export type UserEventType =
  | "notification.updated"
  | "my_tasks.updated"
  | "sidebar.updated";

export type RealtimeEventType = ProjectEventType | UserEventType;

export type RealtimeEvent = {
  type: RealtimeEventType;
  projectId?: string;
  taskId?: string;
  actorId?: string;
  actorName?: string;
  timestamp: string;
};

type RealtimeState = {
  emitter: EventEmitter;
  connectedUsers: Map<string, number>;
};

const g = globalThis as unknown as { __realtimeState?: RealtimeState };

function getState(): RealtimeState {
  if (!g.__realtimeState) {
    g.__realtimeState = {
      emitter: new EventEmitter().setMaxListeners(0),
      connectedUsers: new Map<string, number>(),
    };
  }
  return g.__realtimeState;
}

export const realtimeBus = getState().emitter;

export function projectChannel(projectId: string): string {
  return `project:${projectId}`;
}

export function userChannel(userId: string): string {
  return `user:${userId}`;
}

/** Émet un événement typé sur le canal temps réel d'un projet. */
export function emitProjectEvent(
  projectId: string,
  input: {
    type: ProjectEventType;
    taskId?: string;
    actorId?: string;
    actorName?: string;
  },
): RealtimeEvent {
  const event: RealtimeEvent = {
    type: input.type,
    projectId,
    ...(input.taskId ? { taskId: input.taskId } : {}),
    ...(input.actorId ? { actorId: input.actorId } : {}),
    ...(input.actorName ? { actorName: input.actorName } : {}),
    timestamp: new Date().toISOString(),
  };
  realtimeBus.emit(projectChannel(projectId), event);
  return event;
}

/** Émet un événement typé vers un ou plusieurs utilisateurs (Mon Espace, Sidebar, Inbox). */
export function emitUserEvent(
  userIds: string | Iterable<string>,
  input: {
    type: UserEventType;
    projectId?: string;
    taskId?: string;
    actorId?: string;
    actorName?: string;
  },
): RealtimeEvent {
  const event: RealtimeEvent = {
    type: input.type,
    ...(input.projectId ? { projectId: input.projectId } : {}),
    ...(input.taskId ? { taskId: input.taskId } : {}),
    ...(input.actorId ? { actorId: input.actorId } : {}),
    ...(input.actorName ? { actorName: input.actorName } : {}),
    timestamp: new Date().toISOString(),
  };
  const ids = typeof userIds === "string" ? [userIds] : [...new Set(userIds)];
  for (const uid of ids) {
    if (!uid) continue;
    realtimeBus.emit(userChannel(uid), event);
  }
  return event;
}

/**
 * Notifie tous les utilisateurs actuellement connectés en SSE (ex. changement de visibilité,
 * espace ou groupe). L'événement ne contient aucune donnée privée : chaque client recharge
 * ensuite ses propres données filtrées par RBAC côté serveur.
 */
export function emitConnectedUsers(input: {
  type: UserEventType;
  actorId?: string;
  actorName?: string;
}): void {
  const active = [...getState().connectedUsers.keys()];
  if (active.length === 0) return;
  emitUserEvent(active, input);
}

/** Retourne le nombre exact d'abonnés actifs sur un canal (observabilité & tests anti-fuite). */
export function getChannelListenerCount(channel: string): number {
  return realtimeBus.listenerCount(channel);
}

export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
  "X-Content-Type-Options": "nosniff",
};

const HEARTBEAT_MS = 22_000;

/**
 * Construit une réponse SSE robuste :
 * - En-têtes anti-buffering (Nginx / proxies)
 * - Heartbeat périodique (22s)
 * - Nettoyage idempotent garanti sur `req.signal` (abort) ET `ReadableStream.cancel()`
 * - Format double compatible : événement nommé `realtime` (JSON typé) + `data: change` historique
 */
export function createSseResponse(
  req: Request,
  channel: string,
  opts?: { trackUserId?: string },
): Response {
  const state = getState();
  const enc = new TextEncoder();
  let cleaned = false;
  let ping: ReturnType<typeof setInterval> | null = null;
  let onEvent: ((payload: RealtimeEvent | undefined) => void) | null = null;
  let onAbort: (() => void) | null = null;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (ping) {
      clearInterval(ping);
      ping = null;
    }
    if (onEvent) {
      realtimeBus.off(channel, onEvent);
      onEvent = null;
    }
    if (onAbort) {
      req.signal.removeEventListener("abort", onAbort);
      onAbort = null;
    }
    if (opts?.trackUserId) {
      const current = state.connectedUsers.get(opts.trackUserId) ?? 0;
      if (current <= 1) state.connectedUsers.delete(opts.trackUserId);
      else state.connectedUsers.set(opts.trackUserId, current - 1);
    }
    if (controllerRef) {
      try {
        controllerRef.close();
      } catch {
        // Le contrôleur est déjà fermé.
      }
      controllerRef = null;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;

      const send = (chunk: string) => {
        if (cleaned) return;
        try {
          controller.enqueue(enc.encode(chunk));
        } catch {
          cleanup();
        }
      };

      if (opts?.trackUserId) {
        state.connectedUsers.set(opts.trackUserId, (state.connectedUsers.get(opts.trackUserId) ?? 0) + 1);
      }

      onEvent = (payload) => {
        const event: RealtimeEvent = payload ?? {
          type: channel.startsWith("user:") ? "notification.updated" : "project.updated",
          timestamp: new Date().toISOString(),
        };
        // Événement typé `realtime` pour useRealtimeSync + trame `data: change` pour rétrocompatibilité.
        send(`event: realtime\ndata: ${JSON.stringify(event)}\n\ndata: change\n\n`);
      };

      onAbort = () => cleanup();

      realtimeBus.on(channel, onEvent);
      req.signal.addEventListener("abort", onAbort, { once: true });

      if (req.signal.aborted) {
        cleanup();
        return;
      }

      ping = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);
      send("retry: 3000\n: ok\n\n");
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
