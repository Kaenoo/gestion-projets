/** Formatage humain (français) d'une entrée d'historique, sans dump technique. */

export type ActivityLike = {
  field: string;
  oldValue: unknown;
  newValue: unknown;
  actor?: { name?: string | null } | null;
};

export type ActivityContext = {
  users?: Record<string, string>;
  statuses?: Record<string, string>;
  milestones?: Record<string, string>;
};

export const PRIORITY_LABELS: Record<string, string> = {
  NONE: "Aucune",
  LOW: "Basse",
  NORMAL: "Normale",
  HIGH: "Haute",
  URGENT: "Urgente",
};

const RAW_LABELS: Record<string, string> = {
  title: "titre",
  description: "description",
  priority: "priorité",
  startDate: "date de début",
  dueDate: "échéance",
  ownerId: "responsable",
  parentId: "tâche parente",
  epicId: "epic",
  milestoneId: "jalon",
  statusId: "statut",
  estimateMin: "estimation",
};

function label(value: unknown, context?: Record<string, string>): string {
  if (value === null || value === undefined || value === "") return "—";
  const key = String(value);
  return context?.[key] ?? PRIORITY_LABELS[key] ?? key;
}

function date(value: unknown): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : label(value);
}

function quote(value: string): string {
  return `« ${value} »`;
}

function change(field: string, oldValue: unknown, newValue: unknown, ctx: ActivityContext): string {
  const users = ctx.users;
  const statuses = ctx.statuses;

  if (field === "description") return "a modifié la description";
  if (field === "complétion") {
    return newValue ? "a marqué la tâche comme terminée" : "a réouvert la tâche";
  }
  if (field === "archivage") {
    if (newValue === null || newValue === undefined || newValue === false) return "a restauré la tâche";
    return "a archivé la tâche";
  }
  if (field === "création") return "a créé la tâche";
  if (field === "commentaire") return "a ajouté un commentaire";

  if (field === "titre" || field === "title") {
    if (newValue !== null && newValue !== undefined && oldValue !== null && oldValue !== undefined) {
      return `a renommé la tâche de ${quote(label(oldValue))} à ${quote(label(newValue))}`;
    }
    return `a nommé la tâche ${quote(label(newValue))}`;
  }

  if (field === "statut" || field === "statusId") {
    if (newValue === null || newValue === undefined) return `a retiré le statut`;
    if (oldValue !== null && oldValue !== undefined) {
      return `a passé le statut de ${quote(label(oldValue, statuses))} à ${quote(label(newValue, statuses))}`;
    }
    return `a fixé le statut à ${quote(label(newValue, statuses))}`;
  }

  if (field === "priorité" || field === "priority") {
    if (oldValue !== null && oldValue !== undefined) {
      return `a changé la priorité de ${quote(label(oldValue))} à ${quote(label(newValue))}`;
    }
    return `a fixé la priorité à ${quote(label(newValue))}`;
  }

  if (field === "assignation") {
    if (newValue !== null && newValue !== undefined) return `a assigné ${label(newValue, users)}`;
    return `a retiré ${label(oldValue, users)} des assignés`;
  }

  if (field === "responsable" || field === "ownerId") {
    if (newValue === null || newValue === undefined) return "a retiré le responsable";
    return `a transféré le responsable à ${label(newValue, users)}`;
  }

  if (field === "échéance" || field === "dueDate" || field === "date de début" || field === "startDate") {
    const name = field === "échéance" || field === "dueDate" ? "l'échéance" : "la date de début";
    if (newValue === null || newValue === undefined) return `a retiré ${name}`;
    if (oldValue !== null && oldValue !== undefined) {
      return `a modifié ${name} du ${date(oldValue)} au ${date(newValue)}`;
    }
    return `a fixé ${name} au ${date(newValue)}`;
  }

  if (field === "checklist") {
    if (newValue === null || newValue === undefined) return `a retiré ${quote(label(oldValue))} de la checklist`;
    if (typeof newValue === "boolean") {
      return `a ${newValue ? "coché" : "décoché"} ${quote(label(oldValue))}`;
    }
    return `a ajouté ${quote(label(newValue))} à la checklist`;
  }

  if (field === "étiquette") {
    if (newValue === null || newValue === undefined) return `a retiré l'étiquette ${quote(label(oldValue))}`;
    return `a ajouté l'étiquette ${quote(label(newValue))}`;
  }

  if (field === "pièce jointe") return `a ajouté la pièce jointe ${quote(label(newValue))}`;
  if (field === "sous-tâche") return `a créé la sous-tâche ${quote(label(newValue))}`;
  if (field === "dépendance") {
    return newValue === null || newValue === undefined ? "a retiré une dépendance" : "a ajouté une dépendance";
  }

  if (field === "epic" || field === "epicId") {
    if (newValue === null || newValue === undefined) return "a retiré l'epic";
    return `a associé l'epic ${quote(label(newValue))}`;
  }

  if (field === "jalon" || field === "milestoneId") {
    if (newValue === null || newValue === undefined) return "a retiré le jalon";
    return `a rattaché la tâche au jalon ${quote(label(newValue, ctx.milestones))}`;
  }

  if (field === "jalon_cree") {
    return `a créé le jalon ${quote(label(newValue))}`;
  }

  if (field === "jalon_modifie") {
    return `a modifié le jalon ${quote(label(newValue))}`;
  }

  if (field === "jalon_statut") {
    if (newValue === "REACHED") return `a marqué le jalon ${quote(label(oldValue))} comme atteint`;
    return `a réouvert le jalon ${quote(label(oldValue))}`;
  }

  if (field === "jalon_supprime") {
    return `a supprimé le jalon ${quote(label(oldValue))}`;
  }

  if (field === "temps passé") {
    if (newValue !== null && newValue !== undefined) return `a saisi du temps (${label(newValue)})`;
    return `a supprimé une saisie de temps (${label(oldValue)})`;
  }

  if (field === "estimation" || field === "estimateMin") {
    if (newValue === null || newValue === undefined) return "a retiré l'estimation";
    return `a fixé l'estimation à ${label(newValue)} min`;
  }

  if (field === "tâche parente" || field === "parentId") {
    if (newValue === null || newValue === undefined) return "a retiré la tâche parente";
    return "a défini la tâche parente";
  }

  return `a modifié ${RAW_LABELS[field] ?? field}`;
}

/** Phrase complète, prête à afficher : « Administrateur a modifié la description ». */
export function formatActivity(activity: ActivityLike, ctx: ActivityContext = {}): string {
  const who = activity.actor?.name?.trim();
  const message = change(activity.field, activity.oldValue, activity.newValue, ctx);
  return who ? `${who} ${message}` : message;
}

/** Valeur compacte et propre pour le volet « Voir le détail » (replié par défaut). */
export function activityDetailValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const cleaned = text
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/&(?:nbsp|#160);/gi, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  return cleaned.length > 400 ? `${cleaned.slice(0, 400)}…` : cleaned;
}
