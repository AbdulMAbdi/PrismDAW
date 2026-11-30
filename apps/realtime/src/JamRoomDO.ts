import { DurableObject } from "cloudflare:workers";
import type { ClientMessage, PresenceUser, ServerMessage, UserRole } from "@prismdaw/shared";
import type { Env } from "./env";

export interface SocketAttachment {
  userId: string;
  displayName: string;
  role: UserRole;
}

export class JamRoomDO extends DurableObject<Env> {
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    this.ctx.acceptWebSocket(server);

    // TODO(realtime): attach authenticated user metadata via server.serializeAttachment(...)
    // TODO(realtime): hydrate room snapshot from durable storage / DB API and send ROOM_STATE_SYNC
    // TODO(realtime): broadcast updated PRESENCE_SYNC to connected room members
    void request;

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const raw = typeof message === "string" ? message : new TextDecoder().decode(message);

    let parsed: ClientMessage;
    try {
      parsed = JSON.parse(raw) as ClientMessage;
    } catch {
      this.sendToSocket(ws, {
        type: "ERROR",
        code: "INVALID_JSON",
        message: "Malformed client message payload.",
      });
      return;
    }

    // TODO(realtime): verify RBAC role from ws.deserializeAttachment() before mutating state
    switch (parsed.type) {
      case "ROOM_JOIN":
      case "SYNC_REQUEST":
        // TODO(realtime): register presence user and send ROOM_STATE_SYNC snapshot
        break;
      case "PATTERN_STEP_TOGGLE":
      case "PATTERN_UPSERT":
      case "NOTE_UPSERT":
      case "NOTE_DELETE":
      case "SONG_CLIP_UPSERT":
      case "SONG_CLIP_DELETE":
      case "TRANSPORT_UPDATE":
      case "SHADER_UNIFORMS_UPDATE":
        // TODO(realtime): validate role permissions, increment authoritative seq, persist & broadcast diff
        break;
      case "PATTERN_LOCK_ACQUIRE":
      case "PATTERN_LOCK_RELEASE":
        // TODO(realtime): manage per-pattern soft locks and broadcast PATTERN_LOCK_CHANGED
        break;
      case "CHAT_SEND":
      case "VOICE_STATE_UPDATE":
        // TODO(realtime): validate payload, persist event/chat, and broadcast to room
        break;
      case "WEBRTC_OFFER":
      case "WEBRTC_ANSWER":
      case "WEBRTC_ICE_CANDIDATE":
        // TODO(realtime): relay WebRTC signaling message directly to targetUserId socket
        break;
    }
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    // TODO(realtime): release any pattern soft-locks held by this socket
    // TODO(realtime): remove user from room presence and broadcast PRESENCE_SYNC
    void ws;
    void code;
    void reason;
    void wasClean;
  }

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    // TODO(realtime): log socket error and clean up stale presence/locks
    void ws;
    void error;
  }

  protected broadcast(message: ServerMessage, exclude?: WebSocket): void {
    const payload = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === exclude) continue;
      socket.send(payload);
    }
  }

  protected sendToSocket(ws: WebSocket, message: ServerMessage): void {
    ws.send(JSON.stringify(message));
  }

  protected getPresenceList(): PresenceUser[] {
    // TODO(realtime): reconstruct PresenceUser[] from active hibernatable WebSocket attachments
    return [];
  }
}
