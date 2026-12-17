import { shellData } from "@/lib/shell-data";

export const dynamic = "force-dynamic";

/** Données RBAC-filtrées de la barre latérale (espaces et projets accessibles). */
export async function GET() {
  const shell = await shellData();
  if (!shell) return Response.json({ error: "Authentification requise" }, { status: 401 });
  return Response.json(
    {
      spaces: shell.spaces,
      projects: shell.projects,
      allSpaces: shell.user.role === "ADMIN" ? shell.allSpaces : [],
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
