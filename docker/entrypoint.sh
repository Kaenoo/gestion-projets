#!/bin/sh
set -e

prisma migrate deploy
node prisma/seed.mjs

# Purge des sessions expirées au démarrage (meilleur effort).
node --input-type=module -e "import { PrismaClient } from '@prisma/client'; const db=new PrismaClient(); await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(()=>{}); await db.\$disconnect();" || true

exec node server.js
