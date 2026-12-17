import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { hash, verify } from "@node-rs/argon2";
import { db } from "../db";
import { SESSION_ABSOLUTE_DAYS, SESSION_COOKIE, SESSION_IDLE_DAYS } from "../auth-constants";
import type { AuthProvider } from "../auth-provider";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const IDLE_MS = SESSION_IDLE_DAYS * 864e5;
const ABSOLUTE_MS = SESSION_ABSOLUTE_DAYS * 864e5;
const SLIDING_REFRESH_THRESHOLD_MS = IDLE_MS / 2;

function cookieOptions(expires: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    expires,
    secure: process.env.COOKIE_SECURE === "true",
  };
}

async function clientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for");
  return (fwd?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown").slice(0, 128);
}

export const localAuthProvider: AuthProvider = {
  id: "local",

  async authenticate({ email, password }) {
    if (!password) return null;
    const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user?.passwordHash || user.disabled) return null;
    if (!(await verify(user.passwordHash, password))) return null;
    return { userId: user.id };
  },

  async createSession(userId) {
    const jar = await cookies();
    // Rotation de session au login : révoque toute session précédente portée par le cookie.
    const previousToken = jar.get(SESSION_COOKIE)?.value;
    if (previousToken) {
      await db.session.deleteMany({ where: { id: sha(previousToken) } }).catch(() => {});
    }

    const token = randomBytes(32).toString("hex");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + IDLE_MS);
    await db.session.create({ data: { id: sha(token), userId, createdAt: now, expiresAt } });
    jar.set(SESSION_COOKIE, token, cookieOptions(expiresAt));
    return { token, expiresAt };
  },

  async currentUserId() {
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    if (!token) return null;
    const session = await db.session.findUnique({ where: { id: sha(token) }, include: { user: true } });
    if (!session) return null;

    const now = Date.now();
    const absoluteExpiry = session.createdAt.getTime() + ABSOLUTE_MS;
    if (session.expiresAt.getTime() <= now || absoluteExpiry <= now || session.user.disabled) {
      await db.session.deleteMany({ where: { id: session.id } }).catch(() => {});
      return null;
    }

    // Expiration glissante bornée par l'expiration absolue (30 jours).
    const remaining = session.expiresAt.getTime() - now;
    if (remaining < SLIDING_REFRESH_THRESHOLD_MS) {
      const nextExpiresAt = new Date(Math.min(now + IDLE_MS, absoluteExpiry));
      if (nextExpiresAt.getTime() > session.expiresAt.getTime() + 60_000) {
        await db.session
          .update({ where: { id: session.id }, data: { expiresAt: nextExpiresAt } })
          .catch(() => {});
        try {
          jar.set(SESSION_COOKIE, token, cookieOptions(nextExpiresAt));
        } catch {
          // Lecture en Server Component : la mise à jour du cookie interviendra sur la prochaine route API.
        }
      }
    }

    return session.userId;
  },

  async destroySession() {
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    if (token) await db.session.deleteMany({ where: { id: sha(token) } }).catch(() => {});
    jar.set(SESSION_COOKIE, "", cookieOptions(new Date(0)));
  },

  async destroyUserSessions(userId) {
    await db.session.deleteMany({ where: { userId } });
  },

  async hashPassword(newPassword) {
    return hash(newPassword);
  },

  async setPassword(userId, newPassword) {
    const passwordHash = await this.hashPassword(newPassword);
    await db.user.update({ where: { id: userId }, data: { passwordHash, authProvider: "local" } });
  },

  async verifyPassword(userId, currentPassword) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    return !!user?.passwordHash && verify(user.passwordHash, currentPassword);
  },
};

export async function failedLoginFromIp(): Promise<string> {
  return clientIp();
}
