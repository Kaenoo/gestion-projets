import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { isValidAutoArchiveDays } from "@/lib/archive";
import { normalizeMarkdown } from "@/lib/markdown";
import { bus } from "@/lib/bus";

type Ctx = { params: Promise<{ id: string }> };

const Schema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(200_000).nullable().optional(),
  visibility: z.enum(["PUBLIC_INTERNAL", "PRIVATE"]).optional(),
  isTemplate: z.boolean().optional(),
  epicsEnabled: z.boolean().optional(),
  milestonesEnabled: z.boolean().optional(),
  timeEnabled: z.boolean().optional(),
  fieldsEnabled: z.boolean().optional(),
  depsEnabled: z.boolean().optional(),
  autoArchiveDays: z.number().int().refine(isValidAutoArchiveDays).nullable().optional(),
});

export async function GET(_: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(new Request("http://localhost"), { projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;
  const project = await db.project.findUnique({
    where: { id },
    select: {
      id: true, name: true, description: true, visibility: true, isTemplate: true,
      epicsEnabled: true, milestonesEnabled: true, timeEnabled: true, fieldsEnabled: true, depsEnabled: true, autoArchiveDays: true,
    },
  });
  return Response.json({ project });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const g = await withGuard(req, { write: true, projectId: id, action: "project.settings" });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");
  const data = { ...body.data };
  if (typeof data.description === "string") {
    data.description = normalizeMarkdown(data.description);
  }
  await db.project.update({ where: { id }, data });
  bus.emit(id);
  return Response.json({ ok: true });
}
