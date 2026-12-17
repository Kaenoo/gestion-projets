import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { createProjectFromTemplate } from "@/lib/templates";
import { emitConnectedUsers } from "@/lib/events";

const CreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  spaceId: z.string().min(1).optional(),
  visibility: z.enum(["PUBLIC_INTERNAL", "PRIVATE"]).default("PRIVATE"),
  templateId: z.string().min(1).nullable().optional(),
  includeTasks: z.boolean().optional(),
});

const DEFAULT_COLS = [
  ["À faire", "#64748b", "UNSTARTED"],
  ["En cours", "#f59e0b", "STARTED"],
  ["En revue", "#8b5cf6", "STARTED"],
  ["Terminé", "#10b981", "COMPLETED"],
] as const;

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;

  const body = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  const space = body.data.spaceId
    ? await db.space.findUnique({ where: { id: body.data.spaceId }, select: { id: true } })
    : await db.space.findFirst({ select: { id: true } });
  if (!space) return jsonError(400, "Espace introuvable");

  if (body.data.templateId) {
    try {
      const created = await db.$transaction((tx) =>
        createProjectFromTemplate(tx, {
          templateId: body.data.templateId!,
          name: body.data.name,
          spaceId: space.id,
          visibility: body.data.visibility,
          creatorId: g.user.id,
          includeTasks: body.data.includeTasks ?? true,
        }),
      );
      emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
      return Response.json({ ok: true, id: created.id });
    } catch (e) {
      if (e instanceof Error && e.message === "TEMPLATE_NOT_FOUND") {
        return jsonError(404, "Modèle de projet introuvable");
      }
      throw e;
    }
  }

  const project = await db.project.create({
    data: {
      name: body.data.name,
      spaceId: space.id,
      visibility: body.data.visibility,
      members: { create: { userId: g.user.id, role: "MANAGER" } },
      statuses: {
        create: DEFAULT_COLS.map(([name, color, category], position) => ({
          name,
          color,
          category,
          position,
        })),
      },
    },
    select: { id: true },
  });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, id: project.id });
}
