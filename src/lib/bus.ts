import { EventEmitter } from "node:events";
const g = globalThis as unknown as { bus?: EventEmitter };
export const bus = (g.bus ??= new EventEmitter().setMaxListeners(0));
