import { currentUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { bus } from "@/lib/bus";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  if (!user || !(await can(user, id, "VIEWER"))) return new Response(null, { status: 403 });
  const stream = new ReadableStream({
    start(c) {
      const enc = new TextEncoder();
      const send = (s: string) => c.enqueue(enc.encode(s));
      const onChange = () => send("data: change\n\n");
      const ping = setInterval(() => send(": ping\n\n"), 25000);
      bus.on(id, onChange);
      req.signal.addEventListener("abort", () => { clearInterval(ping); bus.off(id, onChange); c.close(); });
      send(": ok\n\n");
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" } });
}
