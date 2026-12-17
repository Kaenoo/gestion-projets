import { PrismaClient } from "@prisma/client";

const g = globalThis as unknown as { db?: PrismaClient };

export const db = (g.db ??= new PrismaClient({
  log: process.env.NODE_ENV === "production" ? ["error"] : ["warn", "error"],
}));
