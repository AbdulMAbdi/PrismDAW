import { DurableObject } from "cloudflare:workers";
import type {
  Channel,
  ChatMessage,
  ClientMessage,
  Pattern,
  PresenceUser,
  RoomSnapshot,
  ServerMessage,
  ShaderUniforms,
  SongClip,
  TransportState,
  UserRole,
} from "@prismdaw/shared";
import type { Env } from "./env";

export interface SocketAttachment {
  userId: string;
  displayName: string;
  role: UserRole;
  color: string;
}

export interface AuthoritativeRoomState {
  roomId: string;
  seq: number;
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: SongClip[];
  transport: TransportState;
  shaderUniforms: ShaderUniforms;
  presence: PresenceUser[];
  chatMessages: ChatMessage[];
}

function createInitialRoomState(roomId = "default"): AuthoritativeRoomState {
  return {
    roomId,
    seq: 0,
    channels: {},
    patterns: {},
    songClips: [],
    transport: {
      isPlaying: false,
      bpm: 124,
      mode: "pattern",
      playbackMode: "pattern",
      currentStep: 0,
      currentBar: 0,
      songBar: 0,
      activePatternId: null,
      loopEnabled: true,
    },
    shaderUniforms: {
      presetId: "prism-wave",
      intensity: 0.75,
      speed: 1.0,
      colorShift: 0.35,
      bassReactivity: 0.85,
      midReactivity: 0.6,
      trebleReactivity: 0.5,
    },
    presence: [],
    chatMessages: [],
  };
}

export class JamRoomDO extends DurableObject<Env> {
  private roomState: AuthoritativeRoomState = createInitialRoomState();

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    this.ctx.acceptWebSocket(server);

    // TODO(realtime): extract roomId & authenticated user metadata and persist via server.serializeAttachment(...)
    // TODO(realtime): hydrate authoritative roomState from durable storage / DB API before sending ROOM_SNAPSHOT
    // TODO(realtime): register connected PresenceUser, call this.sendSnapshot(server), and broadcast PRESENCE_UPDATE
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

    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    const senderId = attachment?.userId ?? "anonymous";

    await this.handleClientMessage(ws, parsed, senderId);
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    // TODO(realtime): release any pattern soft-locks held by this socket
    // TODO(realtime): remove disconnected user from roomState.presence, increment seq, and broadcast PRESENCE_UPDATE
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

  protected async handleClientMessage(
    ws: WebSocket,
    message: ClientMessage,
    senderId: string,
  ): Promise<void> {
    // TODO(realtime): verify RBAC role from ws.deserializeAttachment() before mutating state
    switch (message.type) {
      case "ROOM_JOIN":
      case "SYNC_REQUEST":
        // TODO(realtime): register presence user on ROOM_JOIN and hydrate client via this.sendSnapshot(ws)
        this.sendSnapshot(ws);
        break;
      case "PATTERN_STEP_TOGGLE":
      case "PATTERN_UPSERT":
      case "PATTERN_LENGTH_UPDATE":
      case "NOTE_UPSERT":
      case "NOTE_DELETE":
      case "CHANNEL_REVERB_UPDATE":
      case "SONG_CLIP_UPSERT":
      case "SONG_CLIP_DELETE":
      case "TRANSPORT_UPDATE":
      case "SHADER_UNIFORMS_UPDATE":
        // TODO(realtime): mutate authoritative roomState, increment roomState.seq, persist snapshot, and broadcast delta with { seq, senderId }
        void senderId;
        break;
      case "PATTERN_LOCK_ACQUIRE":
      case "PATTERN_LOCK_RELEASE":
        // TODO(realtime): manage per-pattern soft locks and broadcast PATTERN_LOCK_CHANGED
        break;
      case "PRESENCE_UPDATE":
      case "VOICE_STATE_UPDATE":
        // TODO(realtime): update sender presence entry, increment seq, and broadcast PRESENCE_UPDATE
        break;
      case "CHAT_SEND":
        // TODO(realtime): construct ChatMessage with server timestamp, append to roomState.chatMessages (bounded), increment seq, and broadcast CHAT_MESSAGE
        break;
      case "WEBRTC_OFFER":
      case "WEBRTC_ANSWER":
      case "WEBRTC_ICE_CANDIDATE":
        // TODO(realtime): relay WebRTC signaling message directly to targetUserId socket
        break;
    }
  }

  protected sendSnapshot(ws: WebSocket): void {
    const snapshot: RoomSnapshot = {
      roomId: this.roomState.roomId,
      channels: this.roomState.channels,
      patterns: this.roomState.patterns,
      songClips: this.roomState.songClips,
      transport: this.roomState.transport,
      shaderUniforms: this.roomState.shaderUniforms,
      presence: this.roomState.presence,
      chatMessages: this.roomState.chatMessages,
    };

    // TODO(realtime): include server-assigned local user metadata if needed on initial join
    this.sendToSocket(ws, {
      type: "ROOM_SNAPSHOT",
      seq: this.roomState.seq,
      senderId: "server",
      snapshot,
    });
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
    return this.roomState.presence;
  }
}
