import { JamRoomDO } from "./JamRoomDO";
import type { Env } from "./env";

export { JamRoomDO };
export type { Env };

const ROOM_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

function extractRoomId(url: URL): string | null {
  const match = /^\/(?:rooms\/([^/]+)(?:\/ws)?|ws\/([^/]+))$/.exec(url.pathname);
  const candidate = match?.[1] ?? match?.[2] ?? url.searchParams.get("roomId");
  if (!candidate || !ROOM_ID_PATTERN.test(candidate)) {
    return null;
  }
  return candidate;
}

const worker: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ status: "ok", service: "prismdaw-realtime" });
    }

    const roomId = extractRoomId(url);
    if (!roomId) {
      return new Response("Missing or invalid roomId", { status: 400 });
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    // TODO(realtime): validate auth token / session cookie and enforce room membership before upgrading
    const stub = env.JAM_ROOM.getByName(roomId);
    return stub.fetch(request);
  },
};

export default worker;
