/** Parsing et formatage des durées (stockées en minutes entières en base). */

export const MAX_DURATION_MINUTES = 600_000; // 10 000 heures

/**
 * Accepte des formats ergonomiques :
 * - "2h30", "2h 30m", "2h30min", "2h"
 * - "45m", "45min", "45"
 * - "1.5h", "1,5h"
 * Retourne un entier >= 1 ou null si invalide.
 */
export function parseDurationMinutes(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const rounded = Math.round(raw);
    return rounded >= 1 && rounded <= MAX_DURATION_MINUTES ? rounded : null;
  }
  const s = raw.trim().toLowerCase().replace(/,/g, ".");
  if (!s) return null;

  // Format combiné : XhYm (ex: "2h30", "2h 30min", "0h45")
  const hm = /^(\d+)\s*h(?:\s*(\d+)\s*(?:m|min)?)?$/.exec(s);
  if (hm) {
    const h = Number(hm[1]);
    const m = hm[2] ? Number(hm[2]) : 0;
    const total = h * 60 + m;
    return total >= 1 && total <= MAX_DURATION_MINUTES ? total : null;
  }

  // Format décimal en heures : "1.5h"
  const decH = /^(\d+(?:\.\d+)?)\s*h$/.exec(s);
  if (decH) {
    const total = Math.round(Number(decH[1]) * 60);
    return total >= 1 && total <= MAX_DURATION_MINUTES ? total : null;
  }

  // Format minutes : "45m", "45min", "45"
  const mins = /^(\d+)\s*(?:m|min)?$/.exec(s);
  if (mins) {
    const total = Number(mins[1]);
    return total >= 1 && total <= MAX_DURATION_MINUTES ? total : null;
  }

  return null;
}

export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return "—";
  const rounded = Math.max(0, Math.round(minutes));
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return `${m}min`;
  if (m === 0) return `${h}h`;
  return `${h}h${String(m).padStart(2, "0")}`;
}

export function timeProgress(loggedMinutes: number, estimateMin: number | null | undefined): {
  percent: number;
  overrun: boolean;
  remaining: number | null;
} {
  const logged = Math.max(0, Math.round(loggedMinutes));
  if (!estimateMin || estimateMin <= 0) {
    return { percent: 0, overrun: false, remaining: null };
  }
  const percent = Math.round((logged / estimateMin) * 100);
  return {
    percent: Math.min(100, percent),
    overrun: logged > estimateMin,
    remaining: estimateMin - logged,
  };
}
