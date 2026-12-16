import { db } from "./db";
import { bus } from "./bus";
import { can } from "./rbac";
import { sendSmtpEmail } from "./smtp";

export type NotificationType =
  | "ASSIGNED"
  | "MENTION"
  | "COMMENT"
  | "STATUS_CHANGED"
  | "DUE_SOON";

export const NOTIFICATION_TYPES: {
  type: NotificationType;
  label: string;
  description: string;
}[] = [
  { type: "ASSIGNED", label: "Assignation à une tâche", description: "Quand une tâche vous est assignée." },
  { type: "MENTION", label: "Mention @ dans un commentaire", description: "Quand quelqu'un vous mentionne." },
  { type: "COMMENT", label: "Nouveau commentaire", description: "Sur une tâche qui vous est assignée ou dont vous êtes responsable." },
  { type: "STATUS_CHANGED", label: "Changement de statut", description: "Quand une tâche qui vous concerne change de colonne." },
  { type: "DUE_SOON", label: "Échéance proche", description: "Rappel dans les 48 h précédant une échéance ou en cas de retard." },
];

export const NOTIFICATION_TYPE_SET = new Set<string>(NOTIFICATION_TYPES.map((n) => n.type));

/**
 * Détecte les utilisateurs mentionnés via `@Nom`, `@Prénom` ou `@email` dans un texte.
 * Pur et testable sans base de données.
 */
export function extractMentionedUserIds(
  body: string,
  collaborators: { id: string; name: string; email: string }[],
): string[] {
  const lower = body.toLowerCase();
  if (!lower.includes("@")) return [];
  const found = new Set<string>();
  for (const user of collaborators) {
    const emailToken = `@${user.email.toLowerCase()}`;
    const nameToken = `@${user.name.trim().toLowerCase()}`;
    const first = user.name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    const firstToken = first.length >= 2 ? `@${first}` : "";
    const has = (token: string) => {
      if (!token) return false;
      let idx = lower.indexOf(token);
      while (idx !== -1) {
        const before = idx === 0 ? " " : lower[idx - 1]!;
        const after = lower[idx + token.length] ?? " ";
        const okBefore = /[\s([{"'.,;:!?]/.test(before);
        const okAfter = /[\s)\]}"'.,;:!?]/.test(after);
        if (okBefore && okAfter) return true;
        idx = lower.indexOf(token, idx + 1);
      }
      return false;
    };
    if (has(emailToken) || has(nameToken) || has(firstToken)) {
      found.add(user.id);
    }
  }
  return [...found];
}

/**
 * Émet des notifications en vérifiant toujours :
 * - exclusion de l'auteur ;
 * - compte actif et accès effectif au projet (RBAC) ;
 * - préférences individuelles (inApp / email) ;
 * - envoi SMTP asynchrone non bloquant (bascule silencieuse en Inbox seule).
 */
export async function notifyUsers(input: {
  type: NotificationType;
  projectId: string;
  taskId?: string | null;
  actorId?: string | null;
  recipientIds: string[];
  message: string;
  subject?: string;
}): Promise<number> {
  const uniqueIds = [...new Set(input.recipientIds)].filter((id) => id && id !== input.actorId);
  if (!uniqueIds.length) return 0;

  const [users, prefs] = await Promise.all([
    db.user.findMany({ where: { id: { in: uniqueIds }, disabled: false } }),
    db.notificationPref.findMany({
      where: { userId: { in: uniqueIds }, type: input.type },
    }),
  ]);
  const prefByUser = new Map(prefs.map((p) => [p.userId, p]));

  let created = 0;
  for (const user of users) {
    if (!(await can(user, input.projectId, "VIEWER"))) continue;
    const pref = prefByUser.get(user.id);
    const wantInApp = pref ? pref.inApp : true;
    const wantEmail = pref ? pref.email : true;

    if (wantInApp) {
      await db.notification.create({
        data: {
          userId: user.id,
          type: input.type,
          taskId: input.taskId ?? null,
          projectId: input.projectId,
          actorId: input.actorId ?? null,
          message: input.message,
        },
      });
      created++;
      bus.emit(`user:${user.id}`);
    }

    if (wantEmail) {
      // Non bloquant : toute erreur SMTP ou SMTP désactivé est absorbée silencieusement.
      void sendSmtpEmail({
        to: user.email,
        subject: input.subject ?? "Notification — Gestion de projets",
        text: input.message,
      });
    }
  }
  return created;
}

/**
 * Rappel paresseux idempotent : génère au plus une notification `DUE_SOON` par tâche
 * et par 24 h pour les tâches actives arrivant à échéance dans les 48 h (ou en retard récent).
 */
export async function ensureDueSoonNotifications(userId: string): Promise<void> {
  const now = new Date();
  const in48h = new Date(now.getTime() + 48 * 3600_000);
  const minus7d = new Date(now.getTime() - 7 * 86_400_000);
  const since24h = new Date(now.getTime() - 24 * 3600_000);

  const tasks = await db.task.findMany({
    where: {
      isTemplate: false,
      archivedAt: null,
      completedAt: null,
      dueDate: { gte: minus7d, lte: in48h },
      OR: [{ ownerId: userId }, { assignees: { some: { userId } } }],
    },
    select: {
      id: true,
      number: true,
      title: true,
      projectId: true,
      dueDate: true,
      project: { select: { name: true } },
    },
    take: 30,
  });
  if (!tasks.length) return;

  const recent = await db.notification.findMany({
    where: {
      userId,
      type: "DUE_SOON",
      taskId: { in: tasks.map((t) => t.id) },
      createdAt: { gte: since24h },
    },
    select: { taskId: true },
  });
  const already = new Set(recent.map((r) => r.taskId));

  for (const t of tasks) {
    if (already.has(t.id)) continue;
    const overdue = t.dueDate && t.dueDate.getTime() < now.getTime();
    await notifyUsers({
      type: "DUE_SOON",
      projectId: t.projectId,
      taskId: t.id,
      actorId: null,
      recipientIds: [userId],
      subject: overdue ? `Échéance dépassée : #${t.number} ${t.title}` : `Échéance proche : #${t.number} ${t.title}`,
      message: overdue
        ? `La tâche #${t.number} « ${t.title} » (${t.project.name}) a dépassé son échéance.`
        : `La tâche #${t.number} « ${t.title} » (${t.project.name}) arrive bientôt à échéance.`,
    });
  }
}
