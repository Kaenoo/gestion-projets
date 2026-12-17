import { z } from "zod";
import type { ProjectRole } from "@prisma/client";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { getAuthProvider } from "@/lib/auth-provider";
import { assertNotLastActiveAdmin } from "@/lib/admin-guards";
import { maxProjectRole, resolveProjectRole } from "@/lib/rbac";
import { auditLog, extractRequestIp } from "@/lib/audit-log";

type Ctx = { params: Promise<{ id: string }> };

export type AccessSource = {
  type: "ADMIN" | "DIRECT" | "GROUP" | "SPACE" | "SPACE_GROUP" | "PUBLIC";
  label: string;
  role: ProjectRole;
};

export async function GET(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { admin: true });
  if ("error" in g) return g.error;
  const { id } = await ctx.params;

  const [user, allGroups, allSpaces, allProjects] = await Promise.all([
    db.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        disabled: true,
        avatarPath: true,
        createdAt: true,
        groups: { select: { group: { select: { id: true, name: true } } }, orderBy: { group: { name: "asc" } } },
        spaces: { select: { spaceId: true, role: true } },
        projects: { select: { projectId: true, role: true } },
      },
    }),
    db.group.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.space.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        groupMembers: { select: { groupId: true, role: true, group: { select: { name: true } } } },
      },
    }),
    db.project.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        spaceId: true,
        visibility: true,
        space: { select: { name: true } },
        groupMembers: { select: { groupId: true, role: true, group: { select: { name: true } } } },
      },
    }),
  ]);

  if (!user) return jsonError(404, "Utilisateur introuvable");

  const userGroupIds = new Set(user.groups.map((gm) => gm.group.id));
  const directSpaces = new Map(user.spaces.map((s) => [s.spaceId, s.role]));
  const directProjects = new Map(user.projects.map((p) => [p.projectId, p.role]));

  const spaceAccesses = allSpaces
    .map((space) => {
      const directRole = directSpaces.get(space.id) ?? null;
      const sources: AccessSource[] = [];
      if (user.role === "ADMIN") sources.push({ type: "ADMIN", label: "Administrateur", role: "MANAGER" });
      if (directRole) sources.push({ type: "DIRECT", label: "Direct", role: directRole });
      const groupRoles: ProjectRole[] = [];
      for (const gm of space.groupMembers) {
        if (userGroupIds.has(gm.groupId)) {
          groupRoles.push(gm.role);
          sources.push({ type: "GROUP", label: `Via groupe ${gm.group.name}`, role: gm.role });
        }
      }
      const effectiveRole = user.role === "ADMIN" ? "MANAGER" : maxProjectRole([directRole, ...groupRoles]);
      return {
        spaceId: space.id,
        spaceName: space.name,
        directRole,
        effectiveRole,
        sources,
      };
    })
    .filter((s) => s.effectiveRole !== null);

  const spaceGroupMap = new Map(
    allSpaces.map((s) => [
      s.id,
      s.groupMembers.filter((gm) => userGroupIds.has(gm.groupId)),
    ]),
  );

  const projectAccesses = allProjects
    .map((project) => {
      const directRole = directProjects.get(project.id) ?? null;
      const spaceDirectRole = directSpaces.get(project.spaceId) ?? null;
      const projGroups = project.groupMembers.filter((gm) => userGroupIds.has(gm.groupId));
      const spGroups = spaceGroupMap.get(project.spaceId) ?? [];

      const sources: AccessSource[] = [];
      if (user.role === "ADMIN") sources.push({ type: "ADMIN", label: "Administrateur", role: "MANAGER" });
      if (directRole) sources.push({ type: "DIRECT", label: "Direct", role: directRole });
      for (const gm of projGroups) {
        sources.push({ type: "GROUP", label: `Via groupe ${gm.group.name}`, role: gm.role });
      }
      if (spaceDirectRole) {
        sources.push({ type: "SPACE", label: `Via espace ${project.space.name}`, role: spaceDirectRole });
      }
      for (const sgm of spGroups) {
        sources.push({ type: "SPACE_GROUP", label: `Via groupe ${sgm.group.name} (espace)`, role: sgm.role });
      }

      const effectiveRole = resolveProjectRole({
        globalRole: user.role,
        projectMemberRole: directRole,
        spaceMemberRole: spaceDirectRole,
        projectGroupRoles: projGroups.map((x) => x.role),
        spaceGroupRoles: spGroups.map((x) => x.role),
        visibility: project.visibility,
      });

      if (effectiveRole && sources.length === 0 && project.visibility === "PUBLIC_INTERNAL") {
        sources.push({ type: "PUBLIC", label: "Interne public", role: "VIEWER" });
      }

      return {
        projectId: project.id,
        projectName: project.name,
        spaceId: project.spaceId,
        spaceName: project.space.name,
        visibility: project.visibility,
        directRole,
        effectiveRole,
        sources,
      };
    })
    .filter((p) => p.effectiveRole !== null);

  return Response.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      disabled: user.disabled,
      hasAvatar: Boolean(user.avatarPath),
      createdAt: user.createdAt,
    },
    groups: user.groups.map((gm) => gm.group),
    spaceAccesses,
    projectAccesses,
    catalog: {
      groups: allGroups,
      spaces: allSpaces.map((s) => ({ id: s.id, name: s.name })),
      projects: allProjects.map((p) => ({ id: p.id, name: p.name, spaceName: p.space.name })),
    },
  });
}

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  disabled: z.boolean().optional(),
  role: z.enum(["ADMIN", "USER"]).optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id } = await ctx.params;
  const body = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  if (id === g.user.id && (body.data.disabled === true || body.data.role === "USER")) {
    return jsonError(400, "Vous ne pouvez pas désactiver ou rétrograder votre propre compte");
  }

  const failure = await db.$transaction(async (tx) => {
    await assertNotLastActiveAdmin(tx, id, body.data);
    await tx.user.update({ where: { id }, data: body.data });
    return null;
  }, { isolationLevel: "Serializable" }).catch((e: unknown) => {
    if (e instanceof Error && (e.message === "LAST_ACTIVE_ADMIN" || e.message === "USER_NOT_FOUND")) {
      return e.message;
    }
    throw e;
  });

  if (failure === "USER_NOT_FOUND") return jsonError(404, "Utilisateur introuvable");
  if (failure === "LAST_ACTIVE_ADMIN") return jsonError(409, "Impossible de désactiver le dernier administrateur actif");

  if (body.data.disabled === true || body.data.role !== undefined) {
    const provider = await getAuthProvider();
    await provider.destroyUserSessions(id);
  }
  const ip = extractRequestIp(req);
  if (body.data.disabled !== undefined) {
    auditLog({
      event: body.data.disabled ? "user.disabled" : "user.enabled",
      outcome: "success",
      actorId: g.user.id,
      actorEmail: g.user.email,
      ip,
      targetType: "user",
      targetId: id,
    });
  }
  if (body.data.role !== undefined) {
    auditLog({
      event: "user.role_changed",
      outcome: "success",
      actorId: g.user.id,
      actorEmail: g.user.email,
      ip,
      targetType: "user",
      targetId: id,
      meta: { role: body.data.role },
    });
  }
  return Response.json({ ok: true });
}

const PasswordSchema = z.object({ newPassword: z.string().min(8).max(200) });

export async function POST(req: Request, ctx: Ctx) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const { id } = await ctx.params;
  const body = PasswordSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Le mot de passe doit contenir au moins 8 caractères");
  const target = await db.user.findUnique({ where: { id }, select: { id: true } });
  if (!target) return jsonError(404, "Utilisateur introuvable");
  const provider = await getAuthProvider();
  await provider.setPassword(id, body.data.newPassword);
  await provider.destroyUserSessions(id);
  auditLog({
    event: "auth.password.reset",
    outcome: "success",
    actorId: g.user.id,
    actorEmail: g.user.email,
    ip: extractRequestIp(req),
    targetType: "user",
    targetId: id,
  });
  return Response.json({ ok: true });
}
