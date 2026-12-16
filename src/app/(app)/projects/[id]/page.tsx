import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { db } from "@/lib/db";
import ProjectWorkspace from "./ProjectWorkspace";

type View = "apercu" | "kanban" | "liste" | "gantt";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ vue?: string; tache?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const user = await requireUser();
  if (!(await can(user, id, "VIEWER"))) notFound();
  const project = await db.project.findUnique({ where: { id }, select: { name: true } });
  if (!project) notFound();

  const canWrite = await can(user, id, "MEMBER");
  const canManage = await can(user, id, "MANAGER");
  const initialView: View =
    query.vue === "apercu" || query.vue === "liste" || query.vue === "gantt" ? query.vue : "kanban";

  return (
    <ProjectWorkspace
      key={id}
      id={id}
      name={project.name}
      readOnly={!canWrite}
      canManage={canManage}
      initialView={initialView}
      initialTaskId={query.tache ?? null}
    />
  );
}
