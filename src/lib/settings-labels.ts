/** Libellés français et palette des réglages projet (aucun enum visible à l'écran). */

export const CATEGORY_LABELS: Record<string, string> = {
  BACKLOG: "Backlog",
  UNSTARTED: "À faire",
  STARTED: "En cours",
  COMPLETED: "Terminé",
  CANCELED: "Annulé",
};

export const ROLE_LABELS: Record<string, string> = {
  MANAGER: "Chef de projet",
  MEMBER: "Membre",
  VIEWER: "Lecteur seul",
};

export const VISIBILITY_LABELS: Record<string, string> = {
  PRIVATE: "Privé",
  PUBLIC_INTERNAL: "Public interne",
};

export const MODULES = [
  { key: "epicsEnabled", title: "Epics", description: "Regrouper les tâches par objectif plus large." },
  { key: "milestonesEnabled", title: "Jalons", description: "Poser des dates clés et échéances majeures sur la frise Gantt." },
  { key: "timeEnabled", title: "Suivi du temps", description: "Saisir des durées passées sur les tâches." },
  { key: "fieldsEnabled", title: "Champs personnalisés", description: "Ajouter des attributs spécifiques au projet." },
  { key: "depsEnabled", title: "Dépendances", description: "Déclarer des relations Bloque / Bloqué par." },
] as const;

export const STATUS_COLORS = [
  "#64748b", "#3b82f6", "#8b5cf6", "#ec4899", "#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6",
];

export function categoryLabel(value: string): string {
  return CATEGORY_LABELS[value] ?? value;
}

export function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}
