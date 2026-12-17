import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { shellData } from "@/lib/shell-data";
import { MonEspace } from "./MonEspace";

export default async function Home() {
  const user = await requireUser();
  const shell = await shellData();
  if (!shell) redirect("/login");

  const templates = shell.projects
    .filter((p) => p.isTemplate)
    .map((p) => ({ id: p.id, name: p.name, spaceName: p.spaceName }));

  return (
    <MonEspace
      projects={shell.projects}
      spaces={user.role === "ADMIN" ? shell.allSpaces : []}
      templates={templates}
      canCreateProject={user.role === "ADMIN"}
    />
  );
}
