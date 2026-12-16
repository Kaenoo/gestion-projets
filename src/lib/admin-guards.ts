import type { GlobalRole, Prisma } from "@prisma/client";

/**
 * Empêche de retirer à l'application son dernier administrateur actif,
 * que ce soit par désactivation ou par rétrogradation.
 */
export async function assertNotLastActiveAdmin(
  tx: Prisma.TransactionClient,
  targetId: string,
  next: { disabled?: boolean; role?: GlobalRole },
): Promise<void> {
  const target = await tx.user.findUnique({
    where: { id: targetId },
    select: { role: true, disabled: true },
  });
  if (!target) throw new Error("USER_NOT_FOUND");

  if (target.role !== "ADMIN") return;
  const losesAdmin = next.role === "USER";
  const getsDisabled = next.disabled === true && !target.disabled;
  if (!losesAdmin && !getsDisabled) return;

  const activeAdmins = await tx.user.count({ where: { role: "ADMIN", disabled: false } });
  if (activeAdmins <= 1) throw new Error("LAST_ACTIVE_ADMIN");
}
