import { PrismaClient } from "@prisma/client";
import { hash } from "@node-rs/argon2";

const db = new PrismaClient();

try {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error("ADMIN_EMAIL et ADMIN_PASSWORD requis");

  const email = ADMIN_EMAIL.trim().toLowerCase();

  // Idempotent : ne crée que l'administrateur absent ; ne modifie jamais un compte existant.
  const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (!existing) {
    const admin = await db.user.create({
      data: {
        email,
        name: "Administrateur",
        role: "ADMIN",
        passwordHash: await hash(ADMIN_PASSWORD),
      },
      select: { id: true },
    });
    // L'espace par défaut est créé une seule fois, sans écraser un espace existant.
    const defaultSpace = await db.space.findFirst({ where: { name: "Général" }, select: { id: true } });
    if (!defaultSpace) {
      await db.space.create({
        data: {
          name: "Général",
          members: { create: { userId: admin.id, role: "MANAGER" } },
        },
      });
    } else {
      const member = await db.spaceMember.findUnique({
        where: { spaceId_userId: { spaceId: defaultSpace.id, userId: admin.id } },
        select: { spaceId: true },
      });
      if (!member) {
        await db.spaceMember.create({ data: { spaceId: defaultSpace.id, userId: admin.id, role: "MANAGER" } });
      }
    }
  }
} finally {
  await db.$disconnect();
}
