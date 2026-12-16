import type { User } from "@prisma/client";

/**
 * Contrat d'authentification. L'implémentation locale (e-mail + mot de passe)
 * est la seule active aujourd'hui ; un futur provider OIDC pourra être ajouté
 * sans toucher aux écrans ni aux routes.
 */
export interface AuthProvider {
  readonly id: string;
  authenticate(input: { email: string; password?: string }): Promise<{ userId: string } | null>;
  createSession(userId: string): Promise<{ token: string; expiresAt: Date }>;
  currentUserId(): Promise<string | null>;
  destroySession(): Promise<void>;
  destroyUserSessions(userId: string): Promise<void>;
  hashPassword(newPassword: string): Promise<string>;
  setPassword(userId: string, newPassword: string): Promise<void>;
  verifyPassword(userId: string, currentPassword: string): Promise<boolean>;
}

export type AuthenticatedUser = Pick<User, "id" | "email" | "name" | "role" | "disabled">;

/** Sélection du provider. Le défaut reste local (réseau isolé). */
export async function getAuthProvider(): Promise<AuthProvider> {
  const id = (process.env.AUTH_PROVIDER ?? "local").trim().toLowerCase();
  if (id === "local") return (await import("./auth-providers/local")).localAuthProvider;
  throw new Error(`Provider d'authentification inconnu: ${id}`);
}
