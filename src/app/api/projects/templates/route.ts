import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/rbac";

/** Liste les projets marqués comme modèles accessibles à l'utilisateur. */
export async function GET() {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Authentification requise" }, { status: 401 });
  const candidates = await db.project.findMany({
    where: { isTemplate: true },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      space: { select: { name: true } },
      _count: { select: { statuses: true, tasks: true, fields: true } },
    },
  });
  const templates = [];
  for (const p of candidates) {
    if (await can(user, p.id, "VIEWER")) templates.push(p);
  }
  return Response.json({ templates });
}
