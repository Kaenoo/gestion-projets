import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { emitConnectedUsers } from "@/lib/events";

const Schema = z.object({ name: z.string().trim().min(1).max(100) });

export async function GET(req: Request) {
  const g = await withGuard(req, { admin: true });
  if ("error" in g) return g.error;
  const spaces = await db.space.findMany({
    orderBy: { name: "asc" },
    include: {
      members: {
        include: { user: { select: { id: true, name: true, email: true, disabled: true } } },
        orderBy: { user: { name: "asc" } },
      },
      groupMembers: {
        include: { group: { select: { id: true, name: true, _count: { select: { members: true } } } } },
        orderBy: { group: { name: "asc" } },
      },
      projects: {
        orderBy: { name: "asc" },
        select: { id: true, name: true, visibility: true },
      },
    },
  });
  return Response.json({ spaces });
}

export async function POST(req: Request) {
  const g = await withGuard(req, { write: true, admin: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Nom invalide");
  const space = await db.space.create({
    data: { name: body.data.name, members: { create: { userId: g.user.id, role: "MANAGER" } } },
    select: { id: true, name: true },
  });
  emitConnectedUsers({ type: "sidebar.updated", actorId: g.user.id, actorName: g.user.name });
  return Response.json({ ok: true, id: space.id, space });
}
