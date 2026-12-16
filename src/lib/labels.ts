export const PRIORITY_LABELS: Record<string, string> = {
  URGENT: "Urgente",
  HIGH: "Haute",
  NORMAL: "Normale",
  LOW: "Basse",
  NONE: "Aucune",
};

export const PRIORITY_COLORS: Record<string, string> = {
  URGENT: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
  HIGH: "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
  NORMAL: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
  LOW: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
  NONE: "",
};

export function priorityLabel(value: string): string {
  return PRIORITY_LABELS[value] ?? value;
}

export function shortDate(value: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short" }).format(new Date(value));
}

export function isOverdue(value: string | null): boolean {
  return !!value && new Date(value).getTime() < Date.now();
}
