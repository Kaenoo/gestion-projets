import { describe, expect, it } from "vitest";
import {
  createSseResponse,
  emitProjectEvent,
  emitUserEvent,
  getChannelListenerCount,
  projectChannel,
  userChannel,
} from "../events";
import { computeReconnectDelayMs, parseRealtimeEvent } from "../realtime-utils";

describe("Bus SSE temps réel & anti-fuite mémoire", () => {
  it("émet des événements typés avec les en-têtes SSE anti-buffering et nettoie le listener sur abort", async () => {
    const projectId = `test-proj-${Date.now()}`;
    const channel = projectChannel(projectId);
    expect(getChannelListenerCount(channel)).toBe(0);

    const controller = new AbortController();
    const req = new Request(`http://localhost/api/projects/${projectId}/events`, {
      signal: controller.signal,
    });
    const res = createSseResponse(req, channel);

    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(res.headers.get("connection")).toBe("keep-alive");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(getChannelListenerCount(channel)).toBe(1);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    // Trame initiale (: ok)
    const initial = await reader.read();
    expect(decoder.decode(initial.value)).toContain(": ok");

    emitProjectEvent(projectId, {
      type: "task.created",
      taskId: "task-123",
      actorId: "user-1",
      actorName: "Alice",
    });

    const msg = await reader.read();
    const text = decoder.decode(msg.value);
    expect(text).toContain("event: realtime");
    expect(text).toContain("data: change");
    const jsonLine = text.split("\n").find((l) => l.startsWith("data: {"));
    const parsed = parseRealtimeEvent(jsonLine?.slice(6) ?? "");
    expect(parsed).toMatchObject({
      type: "task.created",
      projectId,
      taskId: "task-123",
      actorId: "user-1",
      actorName: "Alice",
    });

    // Fermeture via AbortController -> 0 listener résiduel
    controller.abort();
    expect(getChannelListenerCount(channel)).toBe(0);
  });

  it("nettoie aussi le listener lorsque ReadableStream.cancel() est appelé directement", async () => {
    const userId = `test-user-${Date.now()}`;
    const channel = userChannel(userId);
    const req = new Request("http://localhost/api/me/events");
    const res = createSseResponse(req, channel, { trackUserId: userId });

    expect(getChannelListenerCount(channel)).toBe(1);
    emitUserEvent(userId, { type: "my_tasks.updated", taskId: "t-1" });

    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();

    expect(getChannelListenerCount(channel)).toBe(0);
  });

  it("calcule un backoff exponentiel plafonné à 30s avec jitter borné", () => {
    expect(computeReconnectDelayMs(1)).toBe(1000);
    expect(computeReconnectDelayMs(2)).toBe(2000);
    expect(computeReconnectDelayMs(3)).toBe(4000);
    expect(computeReconnectDelayMs(5)).toBe(16000);
    expect(computeReconnectDelayMs(10)).toBe(30000);
    expect(computeReconnectDelayMs(1, 0)).toBe(850);
    expect(computeReconnectDelayMs(1, 1)).toBe(1150);
  });

  it("parse défensivement les charges utiles SSE", () => {
    expect(parseRealtimeEvent("")).toBeNull();
    expect(parseRealtimeEvent("not-json")).toBeNull();
    expect(parseRealtimeEvent("{}")).toBeNull();
    expect(
      parseRealtimeEvent(JSON.stringify({ type: "comment.created", projectId: "p1", taskId: "t1" })),
    ).toMatchObject({
      type: "comment.created",
      projectId: "p1",
      taskId: "t1",
    });
  });
});
