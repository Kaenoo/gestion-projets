import { emitProjectEvent, emitUserEvent, realtimeBus } from "./events";

/**
 * Façade historique sur le bus temps réel unifié (`src/lib/events.ts`).
 * Assure la compatibilité tout en émettant des événements typés sur les canaux unifiés.
 */
export const bus = {
  emit(channel: string) {
    if (channel.startsWith("user:")) {
      emitUserEvent(channel.slice(5), { type: "notification.updated" });
    } else {
      emitProjectEvent(channel, { type: "project.updated" });
    }
  },
  on: realtimeBus.on.bind(realtimeBus),
  off: realtimeBus.off.bind(realtimeBus),
};
