import { notFound } from "next/navigation";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { userCan } from "@/lib/permissions";
import { projectCollaboratorIds } from "@/lib/project-users";
import { db } from "@/lib/db";
import { ProjectSettings } from "./Settings";

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const user = await requireUser();
  const [canRead, canManage] = await Promise.all([
    userCan(user, id, "project.read"),
    userCan(user, id, "project.settings"),
  ]);
  if (!canRead) notFound();

  const [project, statuses, collaboratorIds] = await Promise.all([
    db.project.findUnique({
      where: { id },
      select: {
        id: true, name: true, visibility: true, isTemplate: true,
        epicsEnabled: true, milestonesEnabled: true, timeEnabled: true, fieldsEnabled: true, depsEnabled: true, autoArchiveDays: true,
      },
    }),
    db.status.findMany({
      where: { projectId: id },
      orderBy: { position: "asc" },
      select: {
        id: true, name: true, color: true, category: true, position: true,
        _count: { select: { tasks: { where: { isTemplate: false } } } },
      },
    }),
    projectCollaboratorIds(id),
  ]);
  if (!project) notFound();

  const collaborators = collaboratorIds.size
    ? await db.user.findMany({
        where: { id: { in: [...collaboratorIds] }, disabled: false },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      })
    : [];

  if (!canManage) {
    return (
      <div className="mx-auto max-w-5xl">
        <Link href={`/projects/${id}`} className="text-xs text-zinc-500 hover:text-zinc-900 hover:underline dark:hover:text-zinc-200">← Retour au projet</Link>
        <h1 className="mb-6 mt-1 text-xl font-semibold tracking-tight">Exports · {project.name}</h1>
        <ProjectSettings
          canManage={false}
          initialSection="exports"
          initial={project}
          statuses={statuses.map((s) => ({ ...s, taskCount: s._count.tasks }))}
          members={[]}
          candidates={[]}
          collaborators={collaborators}
          initialFields={[]}
          initialTags={[]}
          initialTemplates={[]}
          initialGroupMembers={[]}
          allGroups={[]}
        />
      </div>
    );
  }

  const [members, fields, tags, memberIds, projectGroups, allGroups, templates] = await Promise.all([
    db.projectMember.findMany({
      where: { projectId: id },
      select: { userId: true, role: true, user: { select: { id: true, name: true, email: true } } },
    }),
    db.customField.findMany({
      where: { projectId: id },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: { id: true, name: true, type: true, options: true, position: true },
    }),
    db.tag.findMany({
      where: { projectId: id },
      orderBy: { name: "asc" },
      select: {
        id: true, name: true, color: true,
        _count: { select: { tasks: { where: { isTemplate: false } } } },
      },
    }),
    db.projectMember.findMany({ where: { projectId: id }, select: { userId: true } }),
    db.projectGroupMember.findMany({
      where: { projectId: id },
      orderBy: { group: { name: "asc" } },
      select: {
        groupId: true,
        role: true,
        group: { select: { id: true, name: true, description: true, _count: { select: { members: true } } } },
      },
    }),
    db.group.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, description: true, _count: { select: { members: true } } },
    }),
    db.task.findMany({
      where: { projectId: id, isTemplate: true, parentId: null, archivedAt: null },
      orderBy: { number: "asc" },
      select: {
        id: true,
        number: true,
        title: true,
        description: true,
        priority: true,
        statusId: true,
        estimateMin: true,
        status: { select: { id: true, name: true, color: true } },
        tags: { select: { id: true, name: true, color: true }, orderBy: { name: "asc" } },
        checklist: { select: { id: true, label: true, rank: true }, orderBy: { rank: "asc" } },
        subtasks: {
          where: { archivedAt: null },
          select: { id: true, title: true },
          orderBy: { number: "asc" },
        },
        _count: { select: { checklist: true, subtasks: true } },
      },
    }),
  ]);

  const candidates = await db.user.findMany({
    where: {
      disabled: false,
      NOT: { id: { in: memberIds.map((r) => r.userId) } },
    },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });

  const allowedSections = new Set(["general", "modules", "workflow", "etiquettes", "modeles", "champs", "membres", "exports", "danger"]);
  const initialSection = query.section && allowedSections.has(query.section) ? query.section : "general";

  return (
    <div className="mx-auto max-w-5xl">
      <Link href={`/projects/${id}`} className="text-xs text-zinc-500 hover:text-zinc-900 hover:underline dark:hover:text-zinc-200">← Retour au projet</Link>
      <h1 className="mb-6 mt-1 text-xl font-semibold tracking-tight">Réglages · {project.name}</h1>
      <ProjectSettings
        canManage
        initialSection={initialSection}
        initial={project}
        statuses={statuses.map((s) => ({ ...s, taskCount: s._count.tasks }))}
        members={members}
        candidates={candidates}
        collaborators={collaborators}
        initialFields={fields}
        initialTags={tags.map((t) => ({ id: t.id, name: t.name, color: t.color, taskCount: t._count.tasks }))}
        initialTemplates={templates}
        initialGroupMembers={projectGroups.map((g) => ({
          groupId: g.groupId,
          role: g.role,
          group: { id: g.group.id, name: g.group.name, description: g.group.description, memberCount: g.group._count.members },
        }))}
        allGroups={allGroups.map((g) => ({ id: g.id, name: g.name, description: g.description, memberCount: g._count.members }))}
      />
    </div>
  );
}
