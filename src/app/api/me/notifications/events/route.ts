import { currentUser } from "@/lib/auth";
import { bus } from "@/lib/bus";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 401 });
  const channel = `user:${user.id}`;
  const stream = new ReadableStream({
    start(c) {
      const enc = new TextEncoder();
      const send = (s: string) => c.enqueue(enc.encode(s));
      const onChange = () => send("data: change\n\n");
      const ping = setInterval(() => send(": ping\n\n"), 25000);
      bus.on(channel, onChange);
      req.signal.addEventListener("abort", () => {
        clearInterval(ping);
        bus.off(channel, onChange);
        c.close();
      });
      send(": ok\n\n");
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" },
  });
}
