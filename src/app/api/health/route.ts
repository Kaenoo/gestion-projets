import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const UPLOADS_DIR = path.join(process.cwd(), "uploads");

/**
 * Sonde de santé publique légère :
 * - Vérifie la réactivité de l'application
 * - Vérifie la connexion PostgreSQL (`SELECT 1`)
 * - Vérifie l'accès en écriture au volume `/app/uploads`
 * Ne divulgue aucun détail interne (message d'erreur, version, hôte, chemin).
 */
export async function GET() {
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };

  try {
    await db.$queryRaw`SELECT 1`;
    await mkdir(UPLOADS_DIR, { recursive: true });
    const probe = path.join(UPLOADS_DIR, `.healthcheck-${randomUUID()}`);
    await writeFile(probe, "ok");
    await unlink(probe);
    return Response.json({ status: "ok" }, { status: 200, headers });
  } catch {
    return Response.json({ status: "degraded" }, { status: 503, headers });
  }
}
