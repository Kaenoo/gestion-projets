import { redirect } from "next/navigation";
import { requireUser } from "./auth";
import { canGlobal } from "./permissions";

/** Garde serveur pour toutes les pages/actions d'administration. */
export async function requireAdmin() {
  const user = await requireUser();
  if (!canGlobal(user.role, "admin.access")) redirect("/");
  return user;
}
