import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { getAuthProvider } from "./auth-provider";
import { LOGIN_WINDOW_MINUTES, MAX_LOGIN_FAILURES, SESSION_COOKIE } from "./auth-constants";

export { SESSION_COOKIE } from "./auth-constants";

async function clientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for");
  return (fwd?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown").slice(0, 128);
}

/** Connexion : limitation des tentatives + délégation au provider configuré. */
export async function login(email: string, password: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  const ip = await clientIp();
  const since = new Date(Date.now() - LOGIN_WINDOW_MINUTES * 60_000);

  const [byEmail, byIp] = await Promise.all([
    db.loginAttempt.count({ where: { email: normalized, success: false, createdAt: { gte: since } } }),
    db.loginAttempt.count({ where: { ip, success: false, createdAt: { gte: since } } }),
  ]);
  if (byEmail >= MAX_LOGIN_FAILURES || byIp >= MAX_LOGIN_FAILURES) return false;

  const provider = await getAuthProvider();
  const identity = await provider.authenticate({ email: normalized, password });
  await db.loginAttempt
    .create({ data: { email: normalized, ip, success: !!identity } })
    .catch(() => {});

  if (!identity) return false;
  await provider.createSession(identity.userId);
  return true;
}

export async function logout(): Promise<void> {
  const provider = await getAuthProvider();
  await provider.destroySession();
}

export async function currentUser() {
  const provider = await getAuthProvider();
  const userId = await provider.currentUserId();
  if (!userId) return null;
  const user = await db.user.findUnique({ where: { id: userId } });
  return user && !user.disabled ? user : null;
}

export async function requireUser() {
  return (await currentUser()) ?? redirect("/login");
}
