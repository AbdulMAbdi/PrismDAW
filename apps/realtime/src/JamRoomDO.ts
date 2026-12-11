import { DurableObject } from "cloudflare:workers";
import {
  clampMixerTrack,
  clampPianoMidi,
  cloneChannelMap,
  createDefaultMixerState,
  normalizeMixerEffectSlot,
  normalizeMixerState,
  normalizePianoNoteTiming,
  createDefaultRoomSnapshot,
  createEmptySteps,
  DEFAULT_CHANNEL_VOLUME,
  DEFAULT_SONG_TITLE,
  getSongDisplayTitle,
  MIXER_MAX_FX_SLOTS,
  resolveChannelPatternVolume,
  resolvePatternChannels,
  validateProducerName,
} from "@prismdaw/shared";
import type {
  Channel,
  ChatMessage,
  ClientMessage,
  MixerEffectSlot,
  MixerState,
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
  mixer?: MixerState;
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
const MIN_CHANNELS = 1;
const MAX_CHANNELS = 16;
const MAX_NAME_LENGTH = 48;
const MAX_SDP_LENGTH = 65_536;
const MAX_ICE_CANDIDATE_LENGTH = 4_096;
const ICE_RATE_WINDOW_MS = 1_000;
const MAX_ICE_PER_WINDOW = 60;

function clampUnit(value: unknown, fallback = 1): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : fallback;
}

function sanitizeLabel(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().slice(0, MAX_NAME_LENGTH);
  return trimmed.length > 0 ? trimmed : fallback;
}

function normalizeChannel(raw: Channel, fallbackOrder: number): Channel {
  return {
    ...raw,
    instrumentId: raw.instrumentId || raw.id,
    name: sanitizeLabel(raw.name, raw.id),
    volume: clampUnit(raw.volume, DEFAULT_CHANNEL_VOLUME),
    reverbSend: clampUnit(raw.reverbSend, 0),
    order:
      typeof raw.order === "number" && Number.isFinite(raw.order)
        ? Math.max(0, Math.floor(raw.order))
        : fallbackOrder,
  };
}

function normalizePatternChannels(
  pattern: Pattern,
  fallbackChannels: Record<string, Channel>,
): Pattern {
  const rawSourceChannels =
    pattern.channels && Object.keys(pattern.channels).length > 0
      ? pattern.channels
      : cloneChannelMap(fallbackChannels);

  const normalizedChannels: Record<string, Channel> = {};
  Object.entries(rawSourceChannels)
    .slice(0, MAX_CHANNELS)
    .forEach(([id, ch], idx) => {
      if (!ch || typeof ch !== "object") return;
      const channelId = ch.id || id;
      normalizedChannels[channelId] = normalizeChannel({ ...ch, id: channelId }, idx);
    });

  const nextSteps: Pattern["stepsByChannel"] = {};
  const nextNotes: Pattern["notesByChannel"] = {};
  const nextReverb: Pattern["reverbByChannel"] = {};
  const nextVolume: Record<string, number> = {};

  for (const [channelId, channel] of Object.entries(normalizedChannels)) {
    const existingSteps = pattern.stepsByChannel?.[channelId];
    if (existingSteps && existingSteps.length === pattern.lengthSteps) {
      nextSteps[channelId] = existingSteps;
    } else if (existingSteps && existingSteps.length > pattern.lengthSteps) {
      nextSteps[channelId] = existingSteps.slice(0, pattern.lengthSteps);
    } else {
      const base = existingSteps ?? [];
      const extra = Array.from(
        { length: Math.max(0, pattern.lengthSteps - base.length) },
        (_, idx) => ({
          index: base.length + idx,
          active: false,
          velocity: 0.85,
        }),
      );
      nextSteps[channelId] = [...base, ...extra];
    }

    const existingNotes = pattern.notesByChannel?.[channelId] ?? [];
    nextNotes[channelId] = existingNotes
      .filter((n) => n.startStep < pattern.lengthSteps)
      .map((n) => {
        const timing = normalizePianoNoteTiming(
          n.startStep,
          n.durationSteps,
          pattern.lengthSteps,
        );
        return {
          ...n,
          midi: clampPianoMidi(n.midi),
          startStep: timing.startStep,
          durationSteps: timing.durationSteps,
        };
      });

    const rev = clampUnit(pattern.reverbByChannel?.[channelId] ?? channel.reverbSend, 0);
    const vol = resolveChannelPatternVolume(pattern, channel, DEFAULT_CHANNEL_VOLUME);
    nextReverb[channelId] = rev;
    nextVolume[channelId] = vol;
    normalizedChannels[channelId] = {
      ...channel,
      volume: vol,
      reverbSend: rev,
    };
  }

  return {
    ...pattern,
    name: sanitizeLabel(pattern.name, `Pattern ${pattern.id}`),
    channels: normalizedChannels,
    stepsByChannel: nextSteps,
    notesByChannel: nextNotes,
    reverbByChannel: nextReverb,
    volumeByChannel: nextVolume,
  };
}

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

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    if (
      typeof this.ctx.setWebSocketAutoResponse === "function" &&
      typeof WebSocketRequestResponsePair !== "undefined"
    ) {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }
  }

  protected async ensureHydrated(roomId: string): Promise<void> {
    if (this.isHydrated) return;

    const defaults = createInitialRoomState(roomId);
    const stored = await this.ctx.storage.get<AuthoritativeRoomState>("roomState");

    if (stored) {
      const rawChannels =
        stored.channels && Object.keys(stored.channels).length > 0
          ? stored.channels
          : defaults.channels;

      const normalizedChannels: Record<string, Channel> = {};
      Object.entries(rawChannels).forEach(([id, ch], idx) => {
        normalizedChannels[id] = normalizeChannel({ ...ch, id }, idx);
      });

      const rawPatterns =
        stored.patterns && Object.keys(stored.patterns).length > 0
          ? stored.patterns
          : defaults.patterns;

      const normalizedPatterns: Record<string, Pattern> = {};
      for (const [id, pat] of Object.entries(rawPatterns)) {
        normalizedPatterns[id] = normalizePatternChannels(
          { ...pat, id },
          normalizedChannels,
        );
      }

      const activePatternId =
        stored.transport?.activePatternId &&
          normalizedPatterns[stored.transport.activePatternId]
          ? stored.transport.activePatternId
          : defaults.transport.activePatternId;

      this.roomState = {
        ...stored,
        roomId: stored.roomId || roomId,
        songTitle: getSongDisplayTitle(stored.songTitle),
        hostUserId: stored.hostUserId ?? null,
        channels: normalizedChannels,
        patterns: normalizedPatterns,
        songClips: Array.isArray(stored.songClips) ? stored.songClips : defaults.songClips,
        transport: {
          ...defaults.transport,
          ...stored.transport,
          activePatternId,
        },
        shaderUniforms: {
          ...defaults.shaderUniforms,
          ...stored.shaderUniforms,
        },
        ...(stored.mixer ? { mixer: normalizeMixerState(stored.mixer) } : {}),
        presence: Array.isArray(stored.presence) ? stored.presence : [],
        chatMessages: Array.isArray(stored.chatMessages)
          ? stored.chatMessages.slice(-MAX_CHAT_MESSAGES)
          : [],
      };

      await this.ctx.storage.put("roomState", this.roomState);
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
    const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
    if (raw === "ping") {
      try {
        ws.send("pong");
      } catch {
        // Ignore stale/closing socket
      }
      return;
    }

    await this.ensureHydrated(this.roomState.roomId);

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
        const validated = validateProducerName(message.displayName);
        const displayName = validated.valid
          ? validated.value
          : attachment?.displayName || "Producer";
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

      case "ROOM_STATE_REPLACE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }

        const defaults = createInitialRoomState(this.roomState.roomId);
        const incoming = message.snapshot;
        if (!incoming || typeof incoming !== "object") return;

        const rawChannels =
          incoming.channels && Object.keys(incoming.channels).length > 0
            ? incoming.channels
            : defaults.channels;

        const normalizedChannels: Record<string, Channel> = {};
        Object.entries(rawChannels)
          .slice(0, MAX_CHANNELS)
          .forEach(([id, ch], idx) => {
            normalizedChannels[id] = normalizeChannel({ ...ch, id }, idx);
          });

        const rawPatterns =
          incoming.patterns && Object.keys(incoming.patterns).length > 0
            ? incoming.patterns
            : defaults.patterns;

        const normalizedPatterns: Record<string, Pattern> = {};
        for (const [id, pat] of Object.entries(rawPatterns)) {
          normalizedPatterns[id] = normalizePatternChannels(
            { ...pat, id },
            normalizedChannels,
          );
        }

        const fallbackPatternId =
          Object.keys(normalizedPatterns)[0] ?? defaults.transport.activePatternId;
        const activePatternId =
          incoming.transport?.activePatternId &&
          normalizedPatterns[incoming.transport.activePatternId]
            ? incoming.transport.activePatternId
            : fallbackPatternId;

        const rawBpm = incoming.transport?.bpm;
        const safeBpm =
          typeof rawBpm === "number" && Number.isFinite(rawBpm)
            ? Math.max(40, Math.min(240, Math.round(rawBpm)))
            : defaults.transport.bpm;

        this.roomState = {
          ...this.roomState,
          songTitle: getSongDisplayTitle(incoming.songTitle ?? this.roomState.songTitle),
          channels: normalizedChannels,
          patterns: normalizedPatterns,
          songClips: Array.isArray(incoming.songClips) ? incoming.songClips : [],
          transport: {
            ...defaults.transport,
            ...(incoming.transport ?? {}),
            bpm: safeBpm,
            isPlaying: false,
            currentStep: 0,
            songBar: 0,
            activePatternId,
          },
          shaderUniforms: {
            ...defaults.shaderUniforms,
            ...(incoming.shaderUniforms ?? {}),
          },
          ...(incoming.mixer ? { mixer: normalizeMixerState(incoming.mixer) } : {}),
          seq: this.roomState.seq + 1,
        };

        await this.ctx.storage.put("roomState", this.roomState);

        const snapshot: RoomSnapshot = {
          roomId: this.roomState.roomId,
          songTitle: getSongDisplayTitle(this.roomState.songTitle),
          hostUserId: this.roomState.hostUserId,
          channels: this.roomState.channels,
          patterns: this.roomState.patterns,
          songClips: this.roomState.songClips,
          transport: this.roomState.transport,
          shaderUniforms: this.roomState.shaderUniforms,
          ...(this.roomState.mixer ? { mixer: this.roomState.mixer } : {}),
          presence: this.getPresenceList(),
          chatMessages: this.roomState.chatMessages,
        };

        this.broadcast({
          type: "ROOM_SNAPSHOT",
          seq: this.roomState.seq,
          senderId,
          snapshot,
        });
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
        const normalized = normalizePatternChannels(
          message.pattern,
          this.roomState.channels,
        );
        this.roomState.patterns[normalized.id] = normalized;
        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "PATTERN_UPSERT",
          seq: this.roomState.seq,
          senderId,
          pattern: normalized,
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
            .map((n) => {
              const timing = normalizePianoNoteTiming(n.startStep, n.durationSteps, nextLength);
              return {
                ...n,
                startStep: timing.startStep,
                durationSteps: timing.durationSteps,
              };
            });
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

        const timing = normalizePianoNoteTiming(
          message.note.startStep,
          message.note.durationSteps,
          pattern.lengthSteps,
        );
        const normalizedNote = {
          ...message.note,
          midi: clampPianoMidi(message.note.midi),
          startStep: timing.startStep,
          durationSteps: timing.durationSteps,
        };
        const existing = pattern.notesByChannel[message.channelId] ?? [];
        const hasNote = existing.some((n) => n.id === normalizedNote.id);
        pattern.notesByChannel[message.channelId] = hasNote
          ? existing.map((n) => (n.id === normalizedNote.id ? normalizedNote : n))
          : [...existing, normalizedNote];

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "NOTE_UPSERT",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          channelId: message.channelId,
          note: normalizedNote,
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

        const clamped = clampUnit(message.reverbSend, 0);
        pattern.reverbByChannel = {
          ...(pattern.reverbByChannel ?? {}),
          [message.channelId]: clamped,
        };
        if (pattern.channels?.[message.channelId]) {
          pattern.channels = {
            ...pattern.channels,
            [message.channelId]: {
              ...pattern.channels[message.channelId]!,
              reverbSend: clamped,
            },
          };
        }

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
        const sanitizedPatch = { ...message.patch };
        if (sanitizedPatch.displayName !== undefined) {
          const validated = validateProducerName(sanitizedPatch.displayName);
          if (!validated.valid) {
            this.sendToSocket(ws, {
              type: "ERROR",
              code: "INVALID_DISPLAY_NAME",
              message: validated.error,
            });
            return;
          }
          sanitizedPatch.displayName = validated.value;
          if (attachment) {
            ws.serializeAttachment({ ...attachment, displayName: validated.value });
          }
        }

        this.roomState.presence = this.roomState.presence.map((u) =>
          u.userId === senderId ? { ...u, ...sanitizedPatch } : u,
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
          return;
        }

        const target = this.findSocketByUserId(message.targetUserId);
        if (target) {
          this.sendToSocket(target, {
            type: "WEBRTC_OFFER",
            fromUserId: senderId,
            sdp: message.sdp,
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
          return;
        }

        const target = this.findSocketByUserId(message.targetUserId);
        if (target) {
          this.sendToSocket(target, {
            type: "WEBRTC_ANSWER",
            fromUserId: senderId,
            sdp: message.sdp,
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
          return;
        }

        if (!this.allowIceCandidate(senderId)) {
          return;
        }

        const target = this.findSocketByUserId(message.targetUserId);
        if (target) {
          this.sendToSocket(target, {
            type: "WEBRTC_ICE_CANDIDATE",
            fromUserId: senderId,
            candidate: message.candidate,
            sdpMid: message.sdpMid,
            sdpMLineIndex: message.sdpMLineIndex,
          });
        }
        break;
      }

      case "CHANNEL_ADD": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }

        const targetPatternId =
          message.patternId ??
          this.roomState.transport.activePatternId ??
          Object.keys(this.roomState.patterns)[0];
        const targetPattern = targetPatternId ? this.roomState.patterns[targetPatternId] : undefined;
        if (!targetPattern || !targetPatternId) return;

        const currentPatternChannels = cloneChannelMap(
          resolvePatternChannels(targetPattern, this.roomState.channels),
        );
        if (Object.keys(currentPatternChannels).length >= MAX_CHANNELS) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "MAX_CHANNELS_REACHED",
            message: `Cannot exceed ${MAX_CHANNELS} channels per pattern.`,
          });
          return;
        }
        const rawChannel = message.channel;
        if (!rawChannel?.id || currentPatternChannels[rawChannel.id]) return;

        const nextOrder = Object.keys(currentPatternChannels).length;
        const nextChannel = normalizeChannel({ ...rawChannel, order: nextOrder }, nextOrder);

        targetPattern.channels = {
          ...currentPatternChannels,
          [nextChannel.id]: nextChannel,
        };
        targetPattern.stepsByChannel[nextChannel.id] ??= createEmptySteps(
          targetPattern.lengthSteps,
        );
        targetPattern.notesByChannel[nextChannel.id] ??= [];
        targetPattern.reverbByChannel[nextChannel.id] ??= nextChannel.reverbSend;
        targetPattern.volumeByChannel = {
          ...(targetPattern.volumeByChannel ?? {}),
          [nextChannel.id]: nextChannel.volume,
        };

        if (targetPatternId === this.roomState.transport.activePatternId) {
          this.roomState.channels = cloneChannelMap(targetPattern.channels);
        }

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_ADD",
          seq: this.roomState.seq,
          senderId,
          patternId: targetPatternId,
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

        const targetPatternId =
          message.patternId ??
          this.roomState.transport.activePatternId ??
          Object.keys(this.roomState.patterns)[0];
        const targetPattern = targetPatternId ? this.roomState.patterns[targetPatternId] : undefined;
        if (!targetPattern || !targetPatternId) return;

        const currentPatternChannels = cloneChannelMap(
          resolvePatternChannels(targetPattern, this.roomState.channels),
        );
        if (!currentPatternChannels[message.channelId]) return;

        if (Object.keys(currentPatternChannels).length <= MIN_CHANNELS) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "MIN_CHANNELS_REACHED",
            message: `At least ${MIN_CHANNELS} channel must remain in the pattern.`,
          });
          return;
        }

        delete currentPatternChannels[message.channelId];

        const compacted: Record<string, Channel> = {};
        Object.values(currentPatternChannels)
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
          .forEach((ch, idx) => {
            compacted[ch.id] = { ...ch, order: idx };
          });

        targetPattern.channels = compacted;
        delete targetPattern.stepsByChannel[message.channelId];
        delete targetPattern.notesByChannel[message.channelId];
        delete targetPattern.reverbByChannel[message.channelId];
        if (targetPattern.volumeByChannel) {
          delete targetPattern.volumeByChannel[message.channelId];
        }

        if (targetPatternId === this.roomState.transport.activePatternId) {
          this.roomState.channels = cloneChannelMap(compacted);
        }

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_REMOVE",
          seq: this.roomState.seq,
          senderId,
          patternId: targetPatternId,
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

        const targetPatternId =
          message.patternId ??
          this.roomState.transport.activePatternId ??
          Object.keys(this.roomState.patterns)[0];
        const targetPattern = targetPatternId ? this.roomState.patterns[targetPatternId] : undefined;
        if (!targetPattern || !targetPatternId) return;

        const currentPatternChannels = cloneChannelMap(
          resolvePatternChannels(targetPattern, this.roomState.channels),
        );
        const currentKeys = Object.keys(currentPatternChannels);
        const seen = new Set<string>();
        const normalizedIds: string[] = [];

        for (const id of message.channelIds) {
          if (typeof id === "string" && currentPatternChannels[id] && !seen.has(id)) {
            seen.add(id);
            normalizedIds.push(id);
          }
        }
        for (const id of currentKeys) {
          if (!seen.has(id)) {
            seen.add(id);
            normalizedIds.push(id);
          }
        }

        const reordered: Record<string, Channel> = {};
        normalizedIds.forEach((id, idx) => {
          const ch = currentPatternChannels[id];
          if (ch) {
            reordered[id] = { ...ch, order: idx };
          }
        });

        targetPattern.channels = reordered;
        if (targetPatternId === this.roomState.transport.activePatternId) {
          this.roomState.channels = cloneChannelMap(reordered);
        }

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_REORDER",
          seq: this.roomState.seq,
          senderId,
          patternId: targetPatternId,
          channelIds: normalizedIds,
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
        const pattern = this.roomState.patterns[message.patternId];
        if (!pattern || !Number.isFinite(message.volume)) return;

        const patternChannels = resolvePatternChannels(pattern, this.roomState.channels);
        const channel = patternChannels[message.channelId];
        if (!channel) return;

        const currentVolume = resolveChannelPatternVolume(
          pattern,
          channel,
          DEFAULT_CHANNEL_VOLUME,
        );
        const clampedVolume = clampUnit(message.volume, currentVolume);
        pattern.volumeByChannel = {
          ...(pattern.volumeByChannel ?? {}),
          [message.channelId]: clampedVolume,
        };
        if (pattern.channels?.[message.channelId]) {
          pattern.channels = {
            ...pattern.channels,
            [message.channelId]: {
              ...pattern.channels[message.channelId]!,
              volume: clampedVolume,
            },
          };
        }

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_VOLUME_UPDATE",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          channelId: message.channelId,
          volume: clampedVolume,
        });
        break;
      }

      case "CHANNEL_MIXER_ROUTE_UPDATE": {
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
        const patternChannels = cloneChannelMap(
          resolvePatternChannels(pattern, this.roomState.channels),
        );
        const channel = patternChannels[message.channelId];
        if (!channel) return;

        const mixerTrack = clampMixerTrack(message.mixerTrack);
        patternChannels[message.channelId] = {
          ...channel,
          mixerTrack,
        };
        pattern.channels = patternChannels;
        if (message.patternId === this.roomState.transport.activePatternId) {
          this.roomState.channels = cloneChannelMap(patternChannels);
        }

        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "CHANNEL_MIXER_ROUTE_UPDATE",
          seq: this.roomState.seq,
          senderId,
          patternId: message.patternId,
          channelId: message.channelId,
          mixerTrack,
        });
        break;
      }

      case "MIXER_INSERT_UPDATE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        const insertId = clampMixerTrack(message.insertId);
        const mixer = this.roomState.mixer
          ? normalizeMixerState(this.roomState.mixer)
          : createDefaultMixerState();
        const existing = mixer.inserts[insertId];
        if (!existing || !message.patch || typeof message.patch !== "object") return;

        const nextPatch: Partial<Pick<typeof existing, "name" | "volume" | "pan" | "muted" | "solo">> = {};
        if (typeof message.patch.name === "string") {
          const trimmed = message.patch.name.trim().slice(0, 24);
          if (trimmed.length > 0) nextPatch.name = trimmed;
        }
        if (typeof message.patch.volume === "number" && Number.isFinite(message.patch.volume)) {
          nextPatch.volume = Math.max(0, Math.min(1.25, message.patch.volume));
        }
        if (typeof message.patch.pan === "number" && Number.isFinite(message.patch.pan)) {
          nextPatch.pan = Math.max(-1, Math.min(1, message.patch.pan));
        }
        if (typeof message.patch.muted === "boolean") {
          nextPatch.muted = message.patch.muted;
        }
        if (typeof message.patch.solo === "boolean" && insertId !== 0) {
          nextPatch.solo = message.patch.solo;
        }

        mixer.inserts[insertId] = { ...existing, ...nextPatch };
        this.roomState.mixer = mixer;
        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "MIXER_INSERT_UPDATE",
          seq: this.roomState.seq,
          senderId,
          insertId,
          patch: nextPatch,
        });
        break;
      }

      case "MIXER_FX_UPDATE": {
        if (!this.canMutateState(ws)) {
          this.sendToSocket(ws, {
            type: "ERROR",
            code: "FORBIDDEN",
            message: "Spectators cannot modify room state.",
          });
          return;
        }
        if (!Array.isArray(message.effects)) return;
        const insertId = clampMixerTrack(message.insertId);
        const mixer = this.roomState.mixer
          ? normalizeMixerState(this.roomState.mixer)
          : createDefaultMixerState();
        const existing = mixer.inserts[insertId];
        if (!existing) return;

        const normalizedEffects: MixerEffectSlot[] = [];
        for (let i = 0; i < message.effects.length && normalizedEffects.length < MIXER_MAX_FX_SLOTS; i += 1) {
          const slot = normalizeMixerEffectSlot(message.effects[i], `fx-${insertId}-${i + 1}`);
          if (slot) normalizedEffects.push(slot);
        }

        mixer.inserts[insertId] = { ...existing, effects: normalizedEffects };
        this.roomState.mixer = mixer;
        this.roomState.seq += 1;
        await this.ctx.storage.put("roomState", this.roomState);
        this.broadcast({
          type: "MIXER_FX_UPDATE",
          seq: this.roomState.seq,
          senderId,
          insertId,
          effects: normalizedEffects,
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

        const sanitizedName = sanitizeLabel(message.name, pattern.name);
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

        const sanitizedTitle = getSongDisplayTitle(
          message.title.trim().slice(0, MAX_NAME_LENGTH),
        );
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
      ...(this.roomState.mixer ? { mixer: this.roomState.mixer } : {}),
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