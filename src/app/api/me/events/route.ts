import { currentUser } from "@/lib/auth";
import { createSseResponse, userChannel } from "@/lib/events";

export const dynamic = "force-dynamic";

/** Flux SSE global par utilisateur (Mon Espace, Sidebar, Notifications Inbox). */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 401 });
  return createSseResponse(req, userChannel(user.id), { trackUserId: user.id });
}
