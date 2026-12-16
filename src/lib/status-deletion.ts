export type StatusDeletionReason = "LAST_STATUS" | "NEEDS_TARGET" | "SAME_STATUS";

export type StatusDeletionPlan =
  | { action: "delete" }
  | { action: "reassign"; targetStatusId: string };

export type StatusDeletionInput = {
  statusId: string;
  targetStatusId: string | null;
  taskCount: number;
  statusCount: number;
};

export type StatusDeletionCheck =
  | { ok: true; plan: StatusDeletionPlan }
  | { ok: false; reason: "LAST_STATUS" | "NEEDS_TARGET" | "SAME_STATUS" };

/**
 * Règle métier stricte : Task.status est en onDelete: Cascade, donc supprimer
 * un statut avec des tâches les détruirait. On exige soit 0 tâche, soit une
 * réaffectation explicite vers un autre statut du même projet.
 */
export function checkStatusDeletion(input: StatusDeletionInput): StatusDeletionCheck {
  if (input.statusCount <= 1) return { ok: false, reason: "LAST_STATUS" };
  if (input.taskCount === 0) return { ok: true, plan: { action: "delete" } };
  if (!input.targetStatusId) return { ok: false, reason: "NEEDS_TARGET" };
  if (input.targetStatusId === input.statusId) return { ok: false, reason: "SAME_STATUS" };
  return { ok: true, plan: { action: "reassign", targetStatusId: input.targetStatusId } };
}

export function statusDeletionError(reason: StatusDeletionReason): string {
  switch (reason) {
    case "LAST_STATUS": return "Le projet doit conserver au moins un statut.";
    case "NEEDS_TARGET": return "Ce statut contient des tâches : indiquez targetStatusId pour les réaffecter.";
    case "SAME_STATUS": return "Le statut cible doit être différent du statut supprimé.";
  }
  return "Suppression impossible.";
}
