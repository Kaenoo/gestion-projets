import type { RealtimeEvent } from "./events";

const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;

/**
 * Calcule un délai de reconnexion progressif (backoff exponentiel plafonné à 30 s).
 * Un facteur aléatoire optionnel (±15 %) évite les tempêtes de reconnexions simultanées.
 */
export function computeReconnectDelayMs(attempt: number, randomFactor?: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const raw = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, safeAttempt - 1));
  if (randomFactor === undefined) return raw;
  const jitter = 0.85 + Math.max(0, Math.min(1, randomFactor)) * 0.3;
  return Math.round(raw * jitter);
}

/** Parse de manière défensive une trame SSE JSON `RealtimeEvent`. */
export function parseRealtimeEvent(raw: string): RealtimeEvent | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RealtimeEvent>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") return null;
    return {
      type: parsed.type,
      projectId: typeof parsed.projectId === "string" ? parsed.projectId : undefined,
      taskId: typeof parsed.taskId === "string" ? parsed.taskId : undefined,
      actorId: typeof parsed.actorId === "string" ? parsed.actorId : undefined,
      actorName: typeof parsed.actorName === "string" ? parsed.actorName : undefined,
      timestamp: typeof parsed.timestamp === "string" ? parsed.timestamp : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
