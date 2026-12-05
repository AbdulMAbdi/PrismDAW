import { DurableObject } from "cloudflare:workers";
import {
  createDefaultRoomSnapshot,
  createEmptySteps,
  DEFAULT_SONG_TITLE,
  getSongDisplayTitle,
} from "@prismdaw/shared";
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
  songTitle: string;
  hostUserId: string | null;
  seq: number;
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: SongClip[];
  transport: TransportState;
  shaderUniforms: ShaderUniforms;
  presence: PresenceUser[];
  chatMessages: ChatMessage[];
}

const PRESENCE_COLORS = [
  "#22d3ee",
  "#f472b6",
  "#a78bfa",
  "#34d399",
  "#fbbf24",
  "#fb923c",
] as const;

const MAX_CHAT_MESSAGES = 100;
const MAX_CHANNELS = 16;
const MAX_NAME_LENGTH = 48;
const MAX_SDP_LENGTH = 65_536;
const MAX_ICE_CANDIDATE_LENGTH = 4_096;
const ICE_RATE_WINDOW_MS = 1_000;
const MAX_ICE_PER_WINDOW = 60;

function createInitialRoomState(roomId = "default"): AuthoritativeRoomState {
  return {
    ...createDefaultRoomSnapshot(roomId),
    songTitle: DEFAULT_SONG_TITLE,
    hostUserId: null,
    seq: 0,
  };
}

export class JamRoomDO extends DurableObject<Env> {
  private roomState: AuthoritativeRoomState = createInitialRoomState();
  private isHydrated = false;
  private iceCounters = new Map<string, { windowStart: number; count: number }>();

  protected async ensureHydrated(roomId: string): Promise<void> {
    if (this.isHydrated) return;

    const defaults = createInitialRoomState(roomId);
    const stored = await this.ctx.storage.get<AuthoritativeRoomState>("roomState");

    if (stored) {
      const hasChannels = Object.keys(stored.channels).length > 0;
      const hasPatterns = Object.keys(stored.patterns).length > 0;

      this.roomState = {
        ...stored,
        roomId: stored.roomId || roomId,
        songTitle: getSongDisplayTitle(stored.songTitle),
        hostUserId: stored.hostUserId ?? null,
        channels: hasChannels ? stored.channels : defaults.channels,
        patterns: hasPatterns ? stored.patterns : defaults.patterns,
        songClips: hasPatterns ? stored.songClips : defaults.songClips,
        transport: {
          ...stored.transport,
          activePatternId:
            stored.transport.activePatternId ?? defaults.transport.activePatternId,
        },
      };

      if (!hasChannels || !hasPatterns) {
        await this.ctx.storage.put("roomState", this.roomState);
      }
    } else {
      this.roomState = defaults;
      await this.ctx.storage.put("roomState", this.roomState);
    }

    this.isHydrated = true;
  }

  protected canMutateState(ws: WebSocket): boolean {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    return attachment?.role === "HOST" || attachment?.role === "PERFORMER";
  }

  protected findSocketByUserId(targetUserId: string): WebSocket | undefined {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as SocketAttachment | null;
      if (attachment?.userId === targetUserId) {
        return socket;
      }
    }
    return undefined;
  }

  protected isTargetPresent(targetUserId: string): boolean {
    if (!targetUserId.trim()) return false;
    return this.roomState.presence.some((user) => user.userId === targetUserId);
  }

  protected allowIceCandidate(senderId: string): boolean {
    const now = Date.now();
    const current = this.iceCounters.get(senderId);

    if (!current || now - current.windowStart >= ICE_RATE_WINDOW_MS) {
      this.iceCounters.set(senderId, { windowStart: now, count: 1 });
      return true;
    }

    if (current.count >= MAX_ICE_PER_WINDOW) {
      return false;
    }

    current.count += 1;
    return true;
  }

  protected async cleanupDisconnectedSocket(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) return;

    const { userId } = attachment;

    const prevCount = this.roomState.presence.length;
    const nextPresence = this.getPresenceList(ws);
    const stillConnected = nextPresence.some((u) => u.userId === userId);

    let stateChanged = false;

    if (!stillConnected) {
      this.iceCounters.delete(userId);
      for (const pattern of Object.values(this.roomState.patterns)) {
        if (pattern.lockedByUserId === userId) {
          pattern.lockedByUserId = null;
          this.roomState.seq += 1;
          stateChanged = true;

          this.broadcast(
            {
              type: "PATTERN_LOCK_CHANGED",
              seq: this.roomState.seq,
              senderId: userId,
              patternId: pattern.id,
              lockedByUserId: null,
            },
            ws,
          );
        }
      }
    }

    if (nextPresence.length !== prevCount) {
      this.roomState.seq += 1;
      stateChanged = true;

      this.broadcast(
        {
          type: "PRESENCE_UPDATE",
          seq: this.roomState.seq,
          senderId: userId,
          users: nextPresence,
        },
        ws,
      );
    }

    if (stateChanged) {
      await this.ctx.storage.put("roomState", this.roomState);
    }
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const url = new URL(request.url);
    const pathMatch = url.pathname.match(/\/rooms\/([^/]+)\/ws/);
    const roomId = url.searchParams.get("roomId") ?? pathMatch?.[1] ?? "default";

    await this.ensureHydrated(roomId);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    this.ctx.acceptWebSocket(server);

    const existingSockets = this.ctx.getWebSockets();
    const userId =
      url.searchParams.get("userId")?.trim() || `user-${crypto.randomUUID().slice(0, 8)}`;
    const displayName =
      url.searchParams.get("displayName")?.trim() || `Guest ${existingSockets.length}`;
    const requestedRole = url.searchParams.get("role")?.trim().toLowerCase();

    let role: UserRole;
    if (this.roomState.hostUserId === null || this.roomState.hostUserId === userId) {
      role = "HOST";
      if (this.roomState.hostUserId !== userId) {
        this.roomState.hostUserId = userId;
        await this.ctx.storage.put("roomState", this.roomState);
      }
    } else if (requestedRole === "spectator") {
      role = "SPECTATOR";
    } else {
      role = "PERFORMER";
    }

    const color =
      url.searchParams.get("color")?.trim() ||
      PRESENCE_COLORS[(existingSockets.length - 1) % PRESENCE_COLORS.length] ||
      "#22d3ee";

    const attachment: SocketAttachment = {
      userId,
      displayName,
      role,
      color,
    };
    server.serializeAttachment(attachment);

    const presenceUser: PresenceUser = {
      userId: attachment.userId,
      displayName: attachment.displayName,
      role: attachment.role,
      color: attachment.color,
      activePatternId: this.roomState.transport.activePatternId,
      isInVoice: false,
      isMuted: false,
      isSpeaking: false,
    };

    const withoutDup = this.roomState.presence.filter((u) => u.userId !== userId);
    this.roomState.presence = [...withoutDup, presenceUser];
    this.roomState.seq += 1;
    await this.ctx.storage.put("roomState", this.roomState);

    console.log("[JamRoomDO] Socket connected:", {
      roomId: this.roomState.roomId,
      userId,
      role,
      presenceIds: this.roomState.presence.map((u) => u.userId),
    });

    this.sendSnapshot(server);

    this.broadcast(
      {
        type: "PRESENCE_UPDATE",
        seq: this.roomState.seq,
        senderId: userId,
        users: this.roomState.presence,
      },
      server,
    );

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.ensureHydrated(this.roomState.roomId);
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
    await this.ensureHydrated(this.roomState.roomId);
    void code;
    void reason;
    void wasClean;
    await this.cleanupDisconnectedSocket(ws);
  }

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    await this.ensureHydrated(this.roomState.roomId);
    console.error("[JamRoomDO] WebSocket error:", error);
    await this.cleanupDisconnectedSocket(ws);
  }

  protected async handleClientMessage(
    ws: WebSocket,
    message: ClientMessage,
    senderId: string,
  ): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;

    switch (message.type) {
      case "ROOM_JOIN": {
        const displayName = message.displayName.trim() || attachment?.displayName || "Guest";
        if (attachment) {
          const updatedAttachment: SocketAttachment = { ...attachment, displayName };
          ws.serializeAttachment(updatedAttachment);

          const existing = this.roomState.presence.find((u) => u.userId === senderId);
          if (existing) {
            this.roomState.presence = this.roomState.presence.map((u) =>
              u.userId === senderId ? { ...u, displayName } : u,
            );
          } else {
            this.roomState.presence = [
              ...this.roomState.presence,
              {
                userId: senderId,
                displayName,
                role: attachment.role,
                color: attachment.color,
                activePatternId: this.roomState.transport.activePatternId,
                isInVoice: false,
                isMuted: false,
                isSpeaking: false,
              },
            ];
          }
          this.roomState.seq += 1;
          await this.ctx.storage.put("roomState", this.roomState);
          this.broadcast({
            type: "PRESENCE_UPDATE",
            seq: this.roomState.seq,
            senderId,
            users: this.roomState.presence,
          });
        }
        this.sendSnapshot(ws);
        break;
      }

      case "SYNC_REQUEST": {
        this.sendSnapshot(ws);
        break;
      }

      case "PATTERN_STEP_TOGGLE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const pattern = this.roomState.patterns[message.patternId];
        const steps = pattern?.stepsByChannel[message.channelId];
        const targetStep = steps?.[message.stepIndex];
        if (!pattern || !steps || !targetStep) return;

        pattern.stepsByChannel[message.channelId] = steps.map((step, idx) =>
          idx === message.stepIndex
            ? {
              ...step,
              active: message.active,
              velocity: message.velocity ?? step.velocity,
            }
            : step,
        );
        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "PATTERN_STEP_TOGGLE",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          channelId: message.channelId,
          stepIndex: message.stepIndex,
          active: message.active,
          velocity: message.velocity,
        });
        break;
      }

      case "PATTERN_UPSERT": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        this.roomState.patterns[message.pattern.id] = message.pattern;
        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "PATTERN_UPSERT",
          seq: this.roomState.seq,
          senderId,
          pattern: message.pattern,
        });
        break;
      }

      case "PATTERN_LENGTH_UPDATE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const pattern = this.roomState.patterns[message.patternId];
        if (!pattern || !Number.isFinite(message.lengthSteps)) return;

        const clampedBars = Math.max(1, Math.min(8, Math.round(message.lengthSteps / 16)));
        const nextLength = clampedBars * 16;

        for (const [channelId, steps] of Object.entries(pattern.stepsByChannel)) {
          if (steps.length >= nextLength) {
            pattern.stepsByChannel[channelId] = steps.slice(0, nextLength);
          } else {
            const extra = Array.from({ length: nextLength - steps.length }, (_, offset) => ({
              index: steps.length + offset,
              active: false,
              velocity: 0.85,
            }));
            pattern.stepsByChannel[channelId] = [...steps, ...extra];
          }
        }
        for (const [channelId, notes] of Object.entries(pattern.notesByChannel)) {
          pattern.notesByChannel[channelId] = notes
            .filter((n) => n.startStep < nextLength)
            .map((n) => ({
              ...n,
              durationSteps: Math.max(1, Math.min(n.durationSteps, nextLength - n.startStep)),
            }));
        }
        pattern.lengthSteps = nextLength;

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "PATTERN_LENGTH_UPDATE",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          lengthSteps: nextLength,
        });
        break;
      }

      case "NOTE_UPSERT": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const pattern = this.roomState.patterns[message.patternId];
        if (!pattern) return;

        const existing = pattern.notesByChannel[message.channelId] ?? [];
        const hasNote = existing.some((n) => n.id === message.note.id);
        pattern.notesByChannel[message.channelId] = hasNote
          ? existing.map((n) => (n.id === message.note.id ? message.note : n))
          : [...existing, message.note];

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "NOTE_UPSERT",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          channelId: message.channelId,
          note: message.note,
        });
        break;
      }

      case "NOTE_DELETE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const pattern = this.roomState.patterns[message.patternId];
        if (!pattern) return;

        const existing = pattern.notesByChannel[message.channelId] ?? [];
        pattern.notesByChannel[message.channelId] = existing.filter(
          (n) => n.id !== message.noteId,
        );

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "NOTE_DELETE",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          channelId: message.channelId,
          noteId: message.noteId,
        });
        break;
      }

      case "CHANNEL_REVERB_UPDATE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const pattern = this.roomState.patterns[message.patternId];
        if (!pattern || !Number.isFinite(message.reverbSend)) return;

        const clamped = Math.max(0, Math.min(1, message.reverbSend));
        pattern.reverbByChannel = {
          ...(pattern.reverbByChannel ?? {}),
          [message.channelId]: clamped,
        };

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_REVERB_UPDATE",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          channelId: message.channelId,
          reverbSend: clamped,
        });
        break;
      }

      case "SONG_CLIP_UPSERT": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const exists = this.roomState.songClips.some((c) => c.id === message.clip.id);
        this.roomState.songClips = exists
          ? this.roomState.songClips.map((c) => (c.id === message.clip.id ? message.clip : c))
          : [...this.roomState.songClips, message.clip];

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "SONG_CLIP_UPSERT",
          seq: this.roomState.seq,
          senderId,
          clip: message.clip,
        });
        break;
      }

      case "SONG_CLIP_DELETE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        this.roomState.songClips = this.roomState.songClips.filter(
          (c) => c.id !== message.clipId,
        );

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "SONG_CLIP_DELETE",
          seq: this.roomState.seq,
          senderId,
          clipId: message.clipId,
        });
        break;
      }

      case "TRANSPORT_UPDATE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const sanitizedPatch: Partial<TransportState> = { ...message.patch };
        if (sanitizedPatch.bpm !== undefined) {
          if (!Number.isFinite(sanitizedPatch.bpm)) {
            delete sanitizedPatch.bpm;
          } else {
            sanitizedPatch.bpm = Math.max(40, Math.min(240, Math.round(sanitizedPatch.bpm)));
          }
        }
        this.roomState.transport = {
          ...this.roomState.transport,
          ...sanitizedPatch,
        };

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "TRANSPORT_UPDATE",
          seq: this.roomState.seq,
          senderId,
          patch: sanitizedPatch,
        });
        break;
      }

      case "SHADER_UNIFORMS_UPDATE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        this.roomState.shaderUniforms = {
          ...this.roomState.shaderUniforms,
          ...message.patch,
        };

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "SHADER_UNIFORMS_UPDATE",
          seq: this.roomState.seq,
          senderId,
          patch: message.patch,
        });
        break;
      }

      case "PATTERN_LOCK_ACQUIRE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot acquire pattern locks.",
          });
          return;
        }
        const pattern = this.roomState.patterns[message.patternId];
        if (!pattern) return;

        if (pattern.lockedByUserId && pattern.lockedByUserId !== senderId) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "PATTERN_LOCKED",
            message: `Pattern ${pattern.name} is already locked by another user.`,
          });
          return;
        }

        pattern.lockedByUserId = senderId;
        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "PATTERN_LOCK_CHANGED",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          lockedByUserId: senderId,
        });
        break;
      }

      case "PATTERN_LOCK_RELEASE": {
        const pattern = this.roomState.patterns[message.patternId];
        if (!pattern) return;

        if (pattern.lockedByUserId === senderId || attachment?.role === "HOST") {
          pattern.lockedByUserId = null;
          this.roomState.seq += 1;
          await this.ctx.storage.put("roomState", this.roomState);
          this.broadcast({
            type: "PATTERN_LOCK_CHANGED",
            seq: this.roomState.seq,
            senderId,
            patternId: message.patternId,
            lockedByUserId: null,
          });
        }
        break;
      }

      case "PRESENCE_UPDATE": {
        this.roomState.presence = this.roomState.presence.map((u) =>
          u.userId === senderId ? { ...u, ...message.patch } : u,
        );
        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "PRESENCE_UPDATE",
          seq: this.roomState.seq,
          senderId,
          users: this.roomState.presence,
        });
        break;
      }

      case "VOICE_STATE_UPDATE": {
        if (typeof message.isInVoice !== "boolean" || typeof message.isMuted !== "boolean") {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "INVALID_VOICE_STATE",
            message: "Voice state requires boolean isInVoice and isMuted flags.",
          });
          return;
        }

        const isSpeaking =
          message.isInVoice && !message.isMuted ? Boolean(message.isSpeaking) : false;

        console.log("[JamRoomDO] VOICE_STATE_UPDATE:", {
          senderId,
          isInVoice: message.isInVoice,
          isMuted: message.isMuted,
          isSpeaking,
        });

        this.roomState.presence = this.roomState.presence.map((u) =>
          u.userId === senderId
            ? {
              ...u,
              isInVoice: message.isInVoice,
              isMuted: message.isMuted,
              isSpeaking,
            }
            : u,
        );

        this.roomState.seq += 1;
        const nextSeq = this.roomState.seq;
        await this.ctx.storage.put("roomState", this.roomState);

        this.broadcast({
          type: "VOICE_STATE_UPDATE",
          seq: nextSeq,
          senderId,
          userId: senderId,
          isInVoice: message.isInVoice,
          isMuted: message.isMuted,
          isSpeaking,
        });

        this.broadcast({
          type: "PRESENCE_UPDATE",
          seq: nextSeq,
          senderId,
          users: this.roomState.presence,
        });
        break;
      }

      case "CHAT_SEND": {
        const content = message.content.trim();
        if (!content) return;

        const chatMessage: ChatMessage = {
          id: `msg-${crypto.randomUUID().slice(0, 8)}`,
          roomId: this.roomState.roomId,
          userId: senderId,
          displayName: attachment?.displayName ?? "Guest",
          content: content.slice(0, 500),
          timestamp: new Date().toISOString(),
        };

        this.roomState.chatMessages = [...this.roomState.chatMessages, chatMessage].slice(
          -MAX_CHAT_MESSAGES,
        );
        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHAT_MESSAGE",
          seq: this.roomState.seq,
          senderId,
          message: chatMessage,
        });
        break;
      }

      case "WEBRTC_OFFER": {
        if (
          typeof message.targetUserId !== "string" ||
          !this.isTargetPresent(message.targetUserId) ||
          typeof message.sdp !== "string" ||
          message.sdp.trim().length === 0 ||
          message.sdp.length > MAX_SDP_LENGTH
        ) {
          console.warn("[JamRoomDO] Dropped invalid WEBRTC_OFFER:", {
            senderId,
            targetUserId: message.targetUserId,
            isTargetPresent:
              typeof message.targetUserId === "string"
                ? this.isTargetPresent(message.targetUserId)
                : false,
            presenceIds: this.roomState.presence.map((u) => u.userId),
          });
          return;
        }

        const target = this.findSocketByUserId(message.targetUserId);
        if (target) {
          console.log("[JamRoomDO] Relaying WEBRTC_OFFER:", {
            fromUserId: senderId,
            targetUserId: message.targetUserId,
            sdpLength: message.sdp.length,
          });
          this.sendToSocket(target, {
            type: "WEBRTC_OFFER",
            fromUserId: senderId,
            sdp: message.sdp,
          });
        } else {
          console.warn("[JamRoomDO] Target socket not found for WEBRTC_OFFER:", {
            fromUserId: senderId,
            targetUserId: message.targetUserId,
          });
        }
        break;
      }

      case "WEBRTC_ANSWER": {
        if (
          typeof message.targetUserId !== "string" ||
          !this.isTargetPresent(message.targetUserId) ||
          typeof message.sdp !== "string" ||
          message.sdp.trim().length === 0 ||
          message.sdp.length > MAX_SDP_LENGTH
        ) {
          console.warn("[JamRoomDO] Dropped invalid WEBRTC_ANSWER:", {
            senderId,
            targetUserId: message.targetUserId,
            isTargetPresent:
              typeof message.targetUserId === "string"
                ? this.isTargetPresent(message.targetUserId)
                : false,
            presenceIds: this.roomState.presence.map((u) => u.userId),
          });
          return;
        }

        const target = this.findSocketByUserId(message.targetUserId);
        if (target) {
          console.log("[JamRoomDO] Relaying WEBRTC_ANSWER:", {
            fromUserId: senderId,
            targetUserId: message.targetUserId,
            sdpLength: message.sdp.length,
          });
          this.sendToSocket(target, {
            type: "WEBRTC_ANSWER",
            fromUserId: senderId,
            sdp: message.sdp,
          });
        } else {
          console.warn("[JamRoomDO] Target socket not found for WEBRTC_ANSWER:", {
            fromUserId: senderId,
            targetUserId: message.targetUserId,
          });
        }
        break;
      }

      case "WEBRTC_ICE_CANDIDATE": {
        if (
          typeof message.targetUserId !== "string" ||
          !this.isTargetPresent(message.targetUserId) ||
          typeof message.candidate !== "string" ||
          message.candidate.trim().length === 0 ||
          message.candidate.length > MAX_ICE_CANDIDATE_LENGTH
        ) {
          console.warn("[JamRoomDO] Dropped invalid WEBRTC_ICE_CANDIDATE:", {
            senderId,
            targetUserId: message.targetUserId,
            isTargetPresent:
              typeof message.targetUserId === "string"
                ? this.isTargetPresent(message.targetUserId)
                : false,
          });
          return;
        }

        if (!this.allowIceCandidate(senderId)) {
          console.warn("[JamRoomDO] Rate-limited WEBRTC_ICE_CANDIDATE from:", senderId);
          return;
        }

        const target = this.findSocketByUserId(message.targetUserId);
        if (target) {
          console.log("[JamRoomDO] Relaying WEBRTC_ICE_CANDIDATE:", {
            fromUserId: senderId,
            targetUserId: message.targetUserId,
            sdpMid: message.sdpMid,
            sdpMLineIndex: message.sdpMLineIndex,
          });
          this.sendToSocket(target, {
            type: "WEBRTC_ICE_CANDIDATE",
            fromUserId: senderId,
            candidate: message.candidate,
            sdpMid: message.sdpMid,
            sdpMLineIndex: message.sdpMLineIndex,
          });
        } else {
          console.warn("[JamRoomDO] Target socket not found for WEBRTC_ICE_CANDIDATE:", {
            fromUserId: senderId,
            targetUserId: message.targetUserId,
          });
        }
        break;
      }

      // =========================================================================
      // v2 Dynamic Channels & Naming Sync Skeleton
      // =========================================================================
      case "CHANNEL_ADD": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        if (Object.keys(this.roomState.channels).length >= MAX_CHANNELS) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "MAX_CHANNELS_REACHED",
            message: `Cannot exceed ${MAX_CHANNELS} channels per studio.`,
          });
          return;
        }
        const rawChannel = message.channel;
        if (!rawChannel?.id || this.roomState.channels[rawChannel.id]) return;

        const sanitizedName = rawChannel.name.trim().slice(0, MAX_NAME_LENGTH) || rawChannel.id;
        const clampedVolume = Number.isFinite(rawChannel.volume)
          ? Math.max(0, Math.min(1, rawChannel.volume))
          : 1;
        const nextOrder = Object.keys(this.roomState.channels).length;
        const nextChannel: Channel = {
          ...rawChannel,
          instrumentId: rawChannel.instrumentId ?? rawChannel.id,
          name: sanitizedName,
          volume: clampedVolume,
          order:
            typeof rawChannel.order === "number" && Number.isFinite(rawChannel.order)
              ? rawChannel.order
              : nextOrder,
        };

        this.roomState.channels[nextChannel.id] = nextChannel;
        // TODO(realtime): verify default steps/notes/reverb seeding for all patterns when adding
        // custom procedural instruments, and broadcast normalized channel payload.
        for (const pattern of Object.values(this.roomState.patterns)) {
          pattern.stepsByChannel[nextChannel.id] ??= createEmptySteps(pattern.lengthSteps);
          pattern.notesByChannel[nextChannel.id] ??= [];
          pattern.reverbByChannel[nextChannel.id] ??= nextChannel.reverbSend ?? 0;
        }

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_ADD",
          seq: this.roomState.seq,
          senderId,
          channel: nextChannel,
        });
        break;
      }

      case "CHANNEL_REMOVE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        if (!this.roomState.channels[message.channelId]) return;

        // TODO(realtime): guard against removing the final remaining channel and coordinate
        // releasing active Piano Roll selection on connected clients when a melodic channel is removed.
        delete this.roomState.channels[message.channelId];
        for (const pattern of Object.values(this.roomState.patterns)) {
          delete pattern.stepsByChannel[message.channelId];
          delete pattern.notesByChannel[message.channelId];
          delete pattern.reverbByChannel[message.channelId];
        }

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_REMOVE",
          seq: this.roomState.seq,
          senderId,
          channelId: message.channelId,
        });
        break;
      }

      case "CHANNEL_REORDER": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        if (!Array.isArray(message.channelIds) || message.channelIds.length === 0) return;

        // TODO(realtime): validate that channelIds is a permutation of current channel keys and
        // append any omitted channels deterministically at the tail.
        const validIds = message.channelIds.filter((id) => Boolean(this.roomState.channels[id]));
        validIds.forEach((id, idx) => {
          const ch = this.roomState.channels[id];
          if (ch) {
            this.roomState.channels[id] = { ...ch, order: idx };
          }
        });

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_REORDER",
          seq: this.roomState.seq,
          senderId,
          channelIds: validIds,
        });
        break;
      }

      case "CHANNEL_VOLUME_UPDATE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const channel = this.roomState.channels[message.channelId];
        if (!channel || !Number.isFinite(message.volume)) return;

        const clampedVolume = Math.max(0, Math.min(1, message.volume));
        this.roomState.channels[message.channelId] = {
          ...channel,
          volume: clampedVolume,
        };

        // TODO(realtime): consider coalescing rapid slider drags or throttling broadcast frequency.
        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_VOLUME_UPDATE",
          seq: this.roomState.seq,
          senderId,
          channelId: message.channelId,
          volume: clampedVolume,
        });
        break;
      }

      case "PATTERN_RENAME": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const pattern = this.roomState.patterns[message.patternId];
        if (!pattern || typeof message.name !== "string") return;

        const sanitizedName = message.name.trim().slice(0, MAX_NAME_LENGTH);
        if (!sanitizedName) return;

        // TODO(realtime): decide whether duplicate pattern names are allowed or disambiguated.
        this.roomState.patterns[message.patternId] = {
          ...pattern,
          name: sanitizedName,
        };

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "PATTERN_RENAME",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          name: sanitizedName,
        });
        break;
      }

      case "SONG_RENAME": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        if (typeof message.title !== "string") return;

        const sanitizedTitle = getSongDisplayTitle(message.title.trim().slice(0, MAX_NAME_LENGTH));
        // TODO(realtime): sync songTitle with Neon cold persistence saves when saving projects.
        this.roomState.songTitle = sanitizedTitle;

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "SONG_RENAME",
          seq: this.roomState.seq,
          senderId,
          title: sanitizedTitle,
        });
        break;
      }
    }
  }

  protected sendSnapshot(ws: WebSocket): void {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;

    const snapshot: RoomSnapshot = {
      roomId: this.roomState.roomId,
      songTitle: getSongDisplayTitle(this.roomState.songTitle),
      hostUserId: this.roomState.hostUserId,
      channels: this.roomState.channels,
      patterns: this.roomState.patterns,
      songClips: this.roomState.songClips,
      transport: this.roomState.transport,
      shaderUniforms: this.roomState.shaderUniforms,
      presence: this.getPresenceList(),
      chatMessages: this.roomState.chatMessages,
    };

    this.sendToSocket(ws, {
      type: "ROOM_SNAPSHOT",
      seq: this.roomState.seq,
      senderId: "server",
      localUserId: attachment?.userId,
      snapshot,
    });
  }

  protected broadcast(message: ServerMessage, exclude?: WebSocket): void {
    const payload = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === exclude) continue;
      try {
        socket.send(payload);
      } catch {
        // Ignore stale/closing sockets; webSocketClose will clean them up
      }
    }
  }

  protected sendToSocket(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Ignore stale/closing socket
    }
  }

  protected getPresenceList(excludeWs?: WebSocket): PresenceUser[] {
    const existingById = new Map(
      this.roomState.presence.map((user) => [user.userId, user]),
    );
    const activeById = new Map<string, PresenceUser>();

    for (const socket of this.ctx.getWebSockets()) {
      if (socket === excludeWs) continue;
      const attachment = socket.deserializeAttachment() as SocketAttachment | null;
      if (!attachment) continue;

      const existing = existingById.get(attachment.userId);
      activeById.set(attachment.userId, {
        userId: attachment.userId,
        displayName: attachment.displayName,
        role: attachment.role,
        color: attachment.color,
        activePatternId: existing?.activePatternId ?? this.roomState.transport.activePatternId,
        isInVoice: existing?.isInVoice ?? false,
        isMuted: existing?.isMuted ?? false,
        isSpeaking: existing?.isSpeaking ?? false,
      });
    }

    const reconstructed = Array.from(activeById.values());
    this.roomState.presence = reconstructed;
    return reconstructed;
  }
}