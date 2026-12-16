import { z } from "zod";
import { db } from "@/lib/db";
import { withGuard, jsonError } from "@/lib/api-guard";
import { NOTIFICATION_TYPES, NOTIFICATION_TYPE_SET } from "@/lib/notifications";

export async function GET(req: Request) {
  const g = await withGuard(req, {});
  if ("error" in g) return g.error;

  const saved = await db.notificationPref.findMany({ where: { userId: g.user.id } });
  const map = new Map(saved.map((s) => [s.type, s]));
  const prefs = NOTIFICATION_TYPES.map((def) => ({
    type: def.type,
    label: def.label,
    description: def.description,
    inApp: map.get(def.type)?.inApp ?? true,
    email: map.get(def.type)?.email ?? true,
  }));
  return Response.json({ prefs });
}

const Schema = z.object({
  prefs: z.array(
    z.object({
      type: z.string().refine((t) => NOTIFICATION_TYPE_SET.has(t)),
      inApp: z.boolean(),
      email: z.boolean(),
    }),
  ).min(1).max(20),
});

export async function PUT(req: Request) {
  const g = await withGuard(req, { write: true });
  if ("error" in g) return g.error;
  const body = Schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonError(400, "Données invalides");

  await db.$transaction(
    body.data.prefs.map((p) =>
      db.notificationPref.upsert({
        where: { userId_type: { userId: g.user.id, type: p.type } },
        create: { userId: g.user.id, type: p.type, inApp: p.inApp, email: p.email },
        update: { inApp: p.inApp, email: p.email },
      }),
    ),
  );
  return Response.json({ ok: true });
}
