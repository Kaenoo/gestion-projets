import { currentUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { createSseResponse, projectChannel } from "@/lib/events";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  if (!user) return new Response(null, { status: 401 });
  if (!(await can(user, id, "VIEWER"))) return new Response(null, { status: 403 });
  return createSseResponse(req, projectChannel(id));
}
