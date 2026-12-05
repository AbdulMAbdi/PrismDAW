import { create } from "zustand";
import {
  createDefaultReverbByChannel,
  createDefaultRoomSnapshot,
  createEmptySteps,
  DEFAULT_SONG_TITLE,
  getSongDisplayTitle,
  INSTRUMENT_CATALOG,
} from "@prismdaw/shared";
import type {
  Channel,
  ChatMessage,
  ConnectionStatus,
  Pattern,
  PianoNote,
  PlaybackMode,
  PresenceUser,
  ServerMessage,
  ShaderUniforms,
  SongClip,
  Step,
  TransportState,
  ShaderPresetId,
  ClientMessage
} from "@prismdaw/shared";
import { getJamRoomSocket, type ConnectOptions } from "@/realtime/jamRoomSocket";
import { getOrCreateSessionIdentity } from "@/realtime/sessionIdentity";

const SHADER_EMIT_THROTTLE_MS = 75;
const initialSnapshot = createDefaultRoomSnapshot();

function isLocalUserSpectator(state: { presence: PresenceUser[]; localUserId: string }): boolean {
  return state.presence.find((u) => u.userId === state.localUserId)?.role === "SPECTATOR";
}

let shaderThrottleTimer: ReturnType<typeof setTimeout> | null = null;
let pendingShaderPatch: Partial<ShaderUniforms> | null = null;

function emitClientMessage(message: ClientMessage): void {
  const socket = getJamRoomSocket();
  if (socket.getStatus() === "connected") {
    socket.send(message);
  }
}

function emitThrottledShaderUpdate(patch: Partial<ShaderUniforms>): void {
  pendingShaderPatch = { ...pendingShaderPatch, ...patch };
  if (shaderThrottleTimer !== null) return;

  shaderThrottleTimer = setTimeout(() => {
    shaderThrottleTimer = null;
    if (pendingShaderPatch) {
      emitClientMessage({
        type: "SHADER_UNIFORMS_UPDATE",
        patch: pendingShaderPatch,
      });
      pendingShaderPatch = null;
    }
  }, SHADER_EMIT_THROTTLE_MS);
}

function createEntityId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function createNoteId(): string {
  return `note-${crypto.randomUUID().slice(0, 8)}`;
}

function clampFinite(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

const VALID_SHADER_PRESETS = new Set<ShaderPresetId>([
  "prism-wave",
  "neon-tunnel",
  "plasma-grid",
  "void-pulse"
]);

const PATTERN_COLORS = ["#8b5cf6", "#06b6d4", "#10b981", "#f59e0b", "#ec4899"] as const;
const MAX_CHANNELS = 16;
const MAX_NAME_LENGTH = 48;

export interface JamStoreState {
  songTitle: string;
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: SongClip[];
  transport: TransportState;
  shaderUniforms: ShaderUniforms;
  presence: PresenceUser[];
  chatMessages: ChatMessage[];
  connectionStatus: ConnectionStatus;
  hostUserId: string | null;
  localUserId: string;
  lastAppliedSeq: number;
  selectedPianoChannelId: string;
  lastNoteDurationSteps: number;
  setConnectionStatus: (status: ConnectionStatus) => void;
  setLocalUserId: (userId: string) => void;
  connectRoom: (roomId: string, options?: ConnectOptions) => void;
  disconnectRoom: () => void;
  togglePlay: () => void;
  pauseTransport: () => void;
  stopTransport: () => void;
  toggleLoop: () => void;
  setBpm: (bpm: number) => void;
  setPlaybackMode: (mode: PlaybackMode) => void;
  setCurrentStep: (step: number) => void;
  toggleStep: (patternId: string, channelId: string, stepIndex: number) => void;
  createPattern: (name?: string) => void;
  selectPattern: (patternId: string) => void;
  setPatternLength: (patternId: string, lengthSteps: number) => void;
  setChannelReverbSend: (channelId: string, value: number) => void;
  // v2 Dynamic Channels & Naming actions
  addChannel: (instrumentId: string) => void;
  removeChannel: (channelId: string) => void;
  reorderChannels: (channelIds: string[]) => void;
  setChannelVolume: (channelId: string, volume: number) => void;
  renamePattern: (patternId: string, name: string) => void;
  renameSong: (title: string) => void;
  selectPianoChannel: (channelId: string) => void;
  upsertPianoNote: (
    patternId: string,
    channelId: string,
    note: Omit<PianoNote, "id"> & { id?: string }
  ) => void;
  deletePianoNote: (patternId: string, channelId: string, noteId: string) => void;
  upsertSongClip: (clip: Omit<SongClip, "id"> & { id?: string }) => void;
  deleteSongClip: (clipId: string) => void;
  setSongBar: (songBar: number) => void;
  updateShaderUniforms: (patch: Partial<ShaderUniforms>) => void;
  sendChatMessage: (content: string) => void;
  applyServerMessage: (message: ServerMessage) => void;
};

export const useJamStore = create<JamStoreState>((set) => ({
  songTitle: getSongDisplayTitle(initialSnapshot.songTitle),
  channels: initialSnapshot.channels,
  patterns: initialSnapshot.patterns,
  songClips: initialSnapshot.songClips,
  transport: initialSnapshot.transport,
  shaderUniforms: initialSnapshot.shaderUniforms,
  presence: [],
  chatMessages: [],
  connectionStatus: "disconnected",
  hostUserId: initialSnapshot.hostUserId ?? null,
  localUserId: "",
  lastAppliedSeq: 0,
  selectedPianoChannelId: "piano",
  lastNoteDurationSteps: 2,
  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),
  setLocalUserId: (localUserId) => set({ localUserId }),
  connectRoom: (roomId, options) => {
    const socket = getJamRoomSocket();
    const identity = getOrCreateSessionIdentity();
    const userId = options?.userId ?? identity.userId;
    const displayName = options?.displayName ?? identity.displayName;

    set({ connectionStatus: "connecting", localUserId: userId, lastAppliedSeq: 0 });
    socket.connect(roomId, {
      userId,
      displayName,
      color: options?.color,
      role: options?.role,
    });
    socket.send({
      type: "ROOM_JOIN",
      roomId,
      displayName,
    });
  },

  disconnectRoom: () => {
    getJamRoomSocket().disconnect();
    if (shaderThrottleTimer !== null) {
      clearTimeout(shaderThrottleTimer);
      shaderThrottleTimer = null;
      pendingShaderPatch = null;
    }
    set({ connectionStatus: "disconnected", lastAppliedSeq: 0 });
  },
  togglePlay: () =>
    set((state) => {
      const nextPlaying = !state.transport.isPlaying;
      return {
        transport: {
          ...state.transport,
          isPlaying: nextPlaying,
          currentStep: nextPlaying ? state.transport.currentStep : 0,
          songBar: nextPlaying ? state.transport.songBar : 0,
        },
      };
    }),

  pauseTransport: () =>
    set((state) => ({
      transport: {
        ...state.transport,
        isPlaying: false,
      },
    })),

  stopTransport: () =>
    set((state) => ({
      transport: {
        ...state.transport,
        isPlaying: false,
        currentStep: 0,
        songBar: 0,
      },
    })),

  toggleLoop: () =>
    set((state) => ({
      transport: {
        ...state.transport,
        loopEnabled: !state.transport.loopEnabled,
      },
    })),

  setBpm: (bpm) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      if (!Number.isFinite(bpm)) return state;
      const clampedBpm = Math.max(40, Math.min(240, Math.round(bpm)));
      if (state.transport.bpm === clampedBpm) return state;

      emitClientMessage({
        type: "TRANSPORT_UPDATE",
        patch: { bpm: clampedBpm },
      });
      return {
        transport: {
          ...state.transport,
          bpm: clampedBpm,
        },
      };
    }),



  setPlaybackMode: (mode) =>
    set((state) => ({
      transport: {
        ...state.transport,
        mode,
        playbackMode: mode,
        currentStep: 0,
        songBar: 0,
      },
    })
    ),

  setCurrentStep: (currentStep) =>
    set((state) => ({
      transport: {
        ...state.transport,
        currentStep,
      },
    })),

  toggleStep: (patternId, channelId, stepIndex) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const channelSteps = pattern.stepsByChannel[channelId];
      if (!channelSteps || stepIndex < 0 || stepIndex >= channelSteps.length) {
        return state;
      }

      const updatedSteps = channelSteps.map((step, idx) =>
        idx === stepIndex ? { ...step, active: !step.active } : step
      );

      const toggledStep = updatedSteps[stepIndex];
      if (toggledStep) {
        emitClientMessage({
          type: "PATTERN_STEP_TOGGLE",
          patternId,
          channelId,
          stepIndex,
          active: toggledStep.active,
          velocity: toggledStep.velocity,
        });
      }
      return {
        patterns: {
          ...state.patterns,
          [patternId]: {
            ...pattern,
            stepsByChannel: {
              ...pattern.stepsByChannel,
              [channelId]: updatedSteps,
            },
          },
        },
      };
    }),

  createPattern: (name) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const id = createEntityId("pat");
      const index = Object.keys(state.patterns).length;
      const patternName = name?.trim() ? name.trim() : `Pattern ${index + 1}`;
      const color = PATTERN_COLORS[index % PATTERN_COLORS.length] ?? "#8b5cf6";
      const lengthSteps = 16;

      const stepsByChannel: Record<string, Step[]> = {};
      const notesByChannel: Record<string, PianoNote[]> = {};

      for (const [channelId, channel] of Object.entries(state.channels)) {
        stepsByChannel[channelId] = createEmptySteps(lengthSteps);
        if (
          channel.kind === "piano" ||
          channel.kind === "guitar" ||
          channel.kind === "synth"
        ) {
          notesByChannel[channelId] = [];
        }
      }

      const newPattern: Pattern = {
        id,
        name: patternName,
        color,
        lengthSteps,
        lockedByUserId: null,
        stepsByChannel,
        notesByChannel,
        reverbByChannel: createDefaultReverbByChannel(),
      };
      emitClientMessage({
        type: "PATTERN_UPSERT",
        pattern: newPattern,
      });
      return {
        patterns: {
          ...state.patterns,
          [id]: newPattern,
        },
        transport: {
          ...state.transport,
          activePatternId: id,
          currentStep: 0,
        },
      };
    }),

  setSongBar: (songBar) =>
    set((state) => {
      const nextBar = Math.max(0, Math.floor(songBar));
      if (state.transport.songBar === nextBar) return state;
      return {
        transport: {
          ...state.transport,
          songBar: nextBar,
        },
      };
    }),

  selectPattern: (patternId) =>
    set((state) => {
      if (!state.patterns[patternId]) return state;
      emitClientMessage({
        type: "PRESENCE_UPDATE",
        patch: { activePatternId: patternId },
      });
      return {
        transport: {
          ...state.transport,
          activePatternId: patternId,
          currentStep: 0,
        },
      };
    }),

  setPatternLength: (patternId, lengthSteps) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const pattern = state.patterns[patternId];
      if (!pattern || !Number.isFinite(lengthSteps)) return state;

      const clampedBars = Math.max(1, Math.min(8, Math.round(lengthSteps / 16)));
      const nextLength = clampedBars * 16;
      if (pattern.lengthSteps === nextLength) return state;

      const nextStepsByChannel: Record<string, Step[]> = {};
      for (const [channelId, steps] of Object.entries(pattern.stepsByChannel)) {
        if (steps.length >= nextLength) {
          nextStepsByChannel[channelId] = steps.slice(0, nextLength);
        } else {
          const extraSteps: Step[] = Array.from(
            { length: nextLength - steps.length },
            (_, offset) => ({
              index: steps.length + offset,
              active: false,
              velocity: 0.85,
            }),
          );
          nextStepsByChannel[channelId] = [...steps, ...extraSteps];
        }
      }

      const nextNotesByChannel: Record<string, PianoNote[]> = {};
      for (const [channelId, notes] of Object.entries(pattern.notesByChannel)) {
        nextNotesByChannel[channelId] = notes
          .filter((note) => note.startStep < nextLength)
          .map((note) => ({
            ...note,
            durationSteps: Math.max(
              1,
              Math.min(note.durationSteps, nextLength - note.startStep),
            ),
          }));
      }

      const isActivePattern = state.transport.activePatternId === patternId;
      const nextCurrentStep =
        isActivePattern && state.transport.currentStep >= nextLength
          ? Math.max(0, nextLength - 1)
          : state.transport.currentStep;

      emitClientMessage({ type: "PATTERN_LENGTH_UPDATE", patternId, lengthSteps: nextLength });
      return {
        patterns: {
          ...state.patterns,
          [patternId]: {
            ...pattern,
            lengthSteps: nextLength,
            stepsByChannel: nextStepsByChannel,
            notesByChannel: nextNotesByChannel,
          },
        },
        transport: {
          ...state.transport,
          currentStep: nextCurrentStep,
        },
      };
    }),

  setChannelReverbSend: (channelId, value) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const patternId = state.transport.activePatternId;
      if (!patternId) return state;
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const currentReverb = pattern.reverbByChannel?.[channelId] ?? 0;
      const nextReverbSend = clampFinite(value, 0, 1, currentReverb);
      if (nextReverbSend === currentReverb) return state;

      emitClientMessage({
        type: "CHANNEL_REVERB_UPDATE",
        patternId,
        channelId,
        reverbSend: nextReverbSend,
      });
      return {
        patterns: {
          ...state.patterns,
          [patternId]: {
            ...pattern,
            reverbByChannel: {
              ...(pattern.reverbByChannel ?? {}),
              [channelId]: nextReverbSend,
            },
          },
        },
      };
    }),

  upsertSongClip: (clip) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const id = clip.id ?? createEntityId("clip");
      const nextClip: SongClip = {
        ...clip,
        id,
        trackIndex: Math.max(0, Math.floor(clip.trackIndex)),
        startBar: Math.max(0, Math.floor(clip.startBar)),
        lengthBars: Math.max(1, Math.floor(clip.lengthBars)),
      };

      emitClientMessage({ type: "SONG_CLIP_UPSERT", clip: nextClip });
      const exists = state.songClips.some((c) => c.id === id);
      return {
        songClips: exists
          ? state.songClips.map((c) => (c.id === id ? nextClip : c))
          : [...state.songClips, nextClip],
      };
    }),

  deleteSongClip: (clipId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      emitClientMessage({ type: "SONG_CLIP_DELETE", clipId });
      return {
        songClips: state.songClips.filter((c) => c.id !== clipId),
      };
    }),

  selectPianoChannel: (channelId) =>
    set((state) => {
      if (!state.channels[channelId]) return state;
      return { selectedPianoChannelId: channelId };
    }),

  upsertPianoNote: (patternId, channelId, note) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const pattern = state.patterns[patternId];
      if (!pattern) return state;
      const resolvedNote: PianoNote = {
        ...note,
        id: note.id ?? createNoteId(),
      };
      const existingNotes = pattern.notesByChannel[channelId] ?? [];
      const alreadyExists = existingNotes.some((n) => n.id === resolvedNote.id);

      const updatedNotes = alreadyExists
        ? existingNotes.map((n) => (n.id === resolvedNote.id ? resolvedNote : n))
        : [...existingNotes, resolvedNote];

      emitClientMessage({ type: "NOTE_UPSERT", patternId, channelId, note: resolvedNote });
      return {
        lastNoteDurationSteps: Math.max(1, Math.min(pattern.lengthSteps, note.durationSteps)),
        patterns: {
          ...state.patterns,
          [patternId]: {
            ...pattern,
            notesByChannel: {
              ...pattern.notesByChannel,
              [channelId]: updatedNotes,
            },
          },
        },
      };
    }),

  deletePianoNote: (patternId, channelId, noteId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const existingNotes = pattern.notesByChannel[channelId] ?? [];
      const updatedNotes = existingNotes.filter((n) => n.id !== noteId);

      emitClientMessage({ type: "NOTE_DELETE", patternId, channelId, noteId });
      return {
        patterns: {
          ...state.patterns,
          [patternId]: {
            ...pattern,
            notesByChannel: {
              ...pattern.notesByChannel,
              [channelId]: updatedNotes,
            },
          },
        },
      };
    }),

  updateShaderUniforms: (patch) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const prev = state.shaderUniforms;

      const presetId =
        patch.presetId && VALID_SHADER_PRESETS.has(patch.presetId)
          ? patch.presetId
          : prev.presetId;

      const nextUniforms: ShaderUniforms = {
        presetId,
        intensity: clampFinite(patch.intensity, 0, 2, prev.intensity),
        speed: clampFinite(patch.speed, 0.1, 4, prev.speed),
        colorShift: clampFinite(patch.colorShift, 0, 1, prev.colorShift),
        bassReactivity: clampFinite(patch.bassReactivity, 0, 2, prev.bassReactivity),
        midReactivity: clampFinite(patch.midReactivity, 0, 2, prev.midReactivity),
        trebleReactivity: clampFinite(patch.trebleReactivity, 0, 2, prev.trebleReactivity),
      };

      emitThrottledShaderUpdate(patch);
      return {
        shaderUniforms: nextUniforms,
      };
    }),

  sendChatMessage: (content) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    emitClientMessage({ type: "CHAT_SEND", content: trimmed });
  },

  // =========================================================================
  // v2 Dynamic Channels & Naming Actions (Scaffold)
  // =========================================================================
  addChannel: (instrumentId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      if (Object.keys(state.channels).length >= MAX_CHANNELS) return state;

      // TODO(store): look up custom preset synthParams and disambiguate duplicate labels (e.g. "Kick 808 2").
      const preset = INSTRUMENT_CATALOG.find((item) => item.id === instrumentId);
      if (!preset) return state;

      const channelId = createEntityId(preset.id);
      const nextOrder = Object.keys(state.channels).length;
      const channel: Channel = {
        id: channelId,
        instrumentId: preset.id,
        name: preset.label,
        kind: preset.kind,
        color: preset.defaultColor,
        volume: 0.85,
        pan: 0,
        reverbSend: 0,
        muted: false,
        solo: false,
        order: nextOrder,
      };

      const nextPatterns: Record<string, Pattern> = {};
      for (const [patternId, pattern] of Object.entries(state.patterns)) {
        nextPatterns[patternId] = {
          ...pattern,
          stepsByChannel: {
            ...pattern.stepsByChannel,
            [channelId]: createEmptySteps(pattern.lengthSteps),
          },
          notesByChannel: {
            ...pattern.notesByChannel,
            [channelId]: [],
          },
          reverbByChannel: {
            ...pattern.reverbByChannel,
            [channelId]: 0,
          },
        };
      }

      emitClientMessage({ type: "CHANNEL_ADD", channel });
      return {
        channels: {
          ...state.channels,
          [channelId]: channel,
        },
        patterns: nextPatterns,
      };
    }),

  removeChannel: (channelId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      if (!state.channels[channelId]) return state;

      // TODO(store): prevent removing the last channel and fall back selectedPianoChannelId
      // to another melodic channel if the active Piano Roll channel is deleted.
      const nextChannels = { ...state.channels };
      delete nextChannels[channelId];

      const nextPatterns: Record<string, Pattern> = {};
      for (const [patternId, pattern] of Object.entries(state.patterns)) {
        const nextSteps = { ...pattern.stepsByChannel };
        const nextNotes = { ...pattern.notesByChannel };
        const nextReverb = { ...pattern.reverbByChannel };
        delete nextSteps[channelId];
        delete nextNotes[channelId];
        delete nextReverb[channelId];
        nextPatterns[patternId] = {
          ...pattern,
          stepsByChannel: nextSteps,
          notesByChannel: nextNotes,
          reverbByChannel: nextReverb,
        };
      }

      const remainingMelodic = Object.values(nextChannels).find(
        (ch) => ch.kind === "piano" || ch.kind === "guitar" || ch.kind === "synth",
      );

      emitClientMessage({ type: "CHANNEL_REMOVE", channelId });
      return {
        channels: nextChannels,
        patterns: nextPatterns,
        selectedPianoChannelId:
          state.selectedPianoChannelId === channelId
            ? (remainingMelodic?.id ?? "")
            : state.selectedPianoChannelId,
      };
    }),

  reorderChannels: (channelIds) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      if (channelIds.length === 0) return state;

      // TODO(store): validate full permutation and preserve any channels omitted from channelIds.
      const nextChannels: Record<string, Channel> = { ...state.channels };
      const validIds = channelIds.filter((id) => Boolean(nextChannels[id]));
      validIds.forEach((id, idx) => {
        const existing = nextChannels[id];
        if (existing) {
          nextChannels[id] = { ...existing, order: idx };
        }
      });

      emitClientMessage({ type: "CHANNEL_REORDER", channelIds: validIds });
      return { channels: nextChannels };
    }),

  setChannelVolume: (channelId, volume) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const channel = state.channels[channelId];
      if (!channel || !Number.isFinite(volume)) return state;

      const clampedVolume = Math.max(0, Math.min(1, volume));
      // TODO(audio): multiply voice gain in engineSingleton & OfflineAudioContext export.
      // TODO(store): consider throttling rapid slider drags before emitting CHANNEL_VOLUME_UPDATE.
      emitClientMessage({
        type: "CHANNEL_VOLUME_UPDATE",
        channelId,
        volume: clampedVolume,
      });
      return {
        channels: {
          ...state.channels,
          [channelId]: {
            ...channel,
            volume: clampedVolume,
          },
        },
      };
    }),

  renamePattern: (patternId, name) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const sanitized = name.trim().slice(0, MAX_NAME_LENGTH);
      if (!sanitized || sanitized === pattern.name) return state;

      // TODO(store): add undo/history hook if inline rename is cancelled or reverted.
      emitClientMessage({ type: "PATTERN_RENAME", patternId, name: sanitized });
      return {
        patterns: {
          ...state.patterns,
          [patternId]: {
            ...pattern,
            name: sanitized,
          },
        },
      };
    }),

  renameSong: (title) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;

      const sanitized = getSongDisplayTitle(title.trim().slice(0, MAX_NAME_LENGTH));
      if (sanitized === state.songTitle) return state;

      // TODO(store): prefill Save Project modal default name from songTitle when saving to Neon.
      emitClientMessage({ type: "SONG_RENAME", title: sanitized });
      return { songTitle: sanitized };
    }),

  applyServerMessage: (message) =>
    set((state) => {
      // 1. Reject stale or out-of-order messages (ROOM_SNAPSHOT always hydrates)
      if (
        message.type !== "ROOM_SNAPSHOT" &&
        "seq" in message &&
        message.seq <= state.lastAppliedSeq
      ) {
        return state;
      }

      // 2. Guard against echo loops for optimistic DAW mutations, while advancing lastAppliedSeq
      const isEchoedMutation =
        message.type !== "ROOM_SNAPSHOT" &&
        message.type !== "CHAT_MESSAGE" &&
        message.type !== "PRESENCE_UPDATE" &&
        message.type !== "VOICE_STATE_UPDATE" &&
        "senderId" in message &&
        message.senderId === state.localUserId;

      if (isEchoedMutation) {
        return "seq" in message ? { lastAppliedSeq: message.seq } : state;
      }

      switch (message.type) {
        case "ROOM_SNAPSHOT": {
          const { snapshot } = message;
          const nextPatterns =
            Object.keys(snapshot.patterns).length > 0 ? snapshot.patterns : state.patterns;
          const fallbackPatternId = Object.keys(nextPatterns)[0] ?? null;
          return {
            songTitle: getSongDisplayTitle(snapshot.songTitle ?? DEFAULT_SONG_TITLE),
            channels:
              Object.keys(snapshot.channels).length > 0 ? snapshot.channels : state.channels,
            patterns: nextPatterns,
            songClips: snapshot.songClips,
            transport: {
              ...snapshot.transport,
              activePatternId: snapshot.transport.activePatternId ?? state.transport.activePatternId ?? fallbackPatternId,
            },
            shaderUniforms: snapshot.shaderUniforms,
            presence: snapshot.presence,
            chatMessages: snapshot.chatMessages,
            hostUserId: snapshot.hostUserId ?? state.hostUserId,
            localUserId: message.localUserId ?? state.localUserId,
            lastAppliedSeq: message.seq,
          };
        }

        case "PATTERN_STEP_TOGGLE": {
          const pattern = state.patterns[message.patternId];
          const steps = pattern?.stepsByChannel[message.channelId];
          if (!pattern || !steps || message.stepIndex < 0 || message.stepIndex >= steps.length) {
            return { lastAppliedSeq: message.seq };
          }
          const updatedSteps = steps.map((step, idx) =>
            idx === message.stepIndex
              ? {
                ...step,
                active: message.active,
                velocity: message.velocity ?? step.velocity,
              }
              : step,
          );
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                stepsByChannel: {
                  ...pattern.stepsByChannel,
                  [message.channelId]: updatedSteps,
                },
              },
            },
          };
        }

        case "PATTERN_UPSERT":
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [message.pattern.id]: message.pattern,
            },
          };

        case "PATTERN_LENGTH_UPDATE": {
          const pattern = state.patterns[message.patternId];
          if (!pattern || !Number.isFinite(message.lengthSteps)) {
            return { lastAppliedSeq: message.seq };
          }
          const nextLength = Math.max(1, Math.min(8, Math.round(message.lengthSteps / 16))) * 16;
          const nextStepsByChannel: Record<string, Step[]> = {};
          for (const [chId, steps] of Object.entries(pattern.stepsByChannel)) {
            nextStepsByChannel[chId] =
              steps.length >= nextLength
                ? steps.slice(0, nextLength)
                : [
                  ...steps,
                  ...Array.from({ length: nextLength - steps.length }, (_, offset) => ({
                    index: steps.length + offset,
                    active: false,
                    velocity: 0.85,
                  })),
                ];
          }
          const nextNotesByChannel: Record<string, PianoNote[]> = {};
          for (const [chId, notes] of Object.entries(pattern.notesByChannel)) {
            nextNotesByChannel[chId] = notes
              .filter((n) => n.startStep < nextLength)
              .map((n) => ({
                ...n,
                durationSteps: Math.max(1, Math.min(n.durationSteps, nextLength - n.startStep)),
              }));
          }
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                lengthSteps: nextLength,
                stepsByChannel: nextStepsByChannel,
                notesByChannel: nextNotesByChannel,
              },
            },
          };
        }

        case "NOTE_UPSERT": {
          const pattern = state.patterns[message.patternId];
          if (!pattern) return { lastAppliedSeq: message.seq };
          const existing = pattern.notesByChannel[message.channelId] ?? [];
          const hasNote = existing.some((n) => n.id === message.note.id);
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                notesByChannel: {
                  ...pattern.notesByChannel,
                  [message.channelId]: hasNote
                    ? existing.map((n) => (n.id === message.note.id ? message.note : n))
                    : [...existing, message.note],
                },
              },
            },
          };
        }

        case "NOTE_DELETE": {
          const pattern = state.patterns[message.patternId];
          if (!pattern) return { lastAppliedSeq: message.seq };
          const existing = pattern.notesByChannel[message.channelId] ?? [];
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                notesByChannel: {
                  ...pattern.notesByChannel,
                  [message.channelId]: existing.filter((n) => n.id !== message.noteId),
                },
              },
            },
          };
        }

        case "CHANNEL_REVERB_UPDATE": {
          const pattern = state.patterns[message.patternId];
          if (!pattern) return { lastAppliedSeq: message.seq };
          const currentReverb = pattern.reverbByChannel?.[message.channelId] ?? 0;
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                reverbByChannel: {
                  ...(pattern.reverbByChannel ?? {}),
                  [message.channelId]: clampFinite(message.reverbSend, 0, 1, currentReverb),
                },
              },
            },
          };
        }

        case "SONG_CLIP_UPSERT": {
          const exists = state.songClips.some((c) => c.id === message.clip.id);
          return {
            lastAppliedSeq: message.seq,
            songClips: exists
              ? state.songClips.map((c) => (c.id === message.clip.id ? message.clip : c))
              : [...state.songClips, message.clip],
          };
        }

        case "SONG_CLIP_DELETE":
          return {
            lastAppliedSeq: message.seq,
            songClips: state.songClips.filter((c) => c.id !== message.clipId),
          };

        case "TRANSPORT_UPDATE":
          return {
            lastAppliedSeq: message.seq,
            transport: {
              ...state.transport,
              ...message.patch,
            },
          };

        case "SHADER_UNIFORMS_UPDATE": {
          const prev = state.shaderUniforms;
          const presetId =
            message.patch.presetId && VALID_SHADER_PRESETS.has(message.patch.presetId)
              ? message.patch.presetId
              : prev.presetId;
          return {
            lastAppliedSeq: message.seq,
            shaderUniforms: {
              presetId,
              intensity: clampFinite(message.patch.intensity, 0, 2, prev.intensity),
              speed: clampFinite(message.patch.speed, 0.1, 4, prev.speed),
              colorShift: clampFinite(message.patch.colorShift, 0, 1, prev.colorShift),
              bassReactivity: clampFinite(message.patch.bassReactivity, 0, 2, prev.bassReactivity),
              midReactivity: clampFinite(message.patch.midReactivity, 0, 2, prev.midReactivity),
              trebleReactivity: clampFinite(
                message.patch.trebleReactivity,
                0,
                2,
                prev.trebleReactivity,
              ),
            },
          };
        }

        case "PRESENCE_UPDATE":
          return {
            lastAppliedSeq: message.seq,
            presence: message.users,
          };

        case "CHAT_MESSAGE": {
          const alreadyExists = state.chatMessages.some((m) => m.id === message.message.id);
          return {
            lastAppliedSeq: message.seq,
            chatMessages: alreadyExists
              ? state.chatMessages
              : [...state.chatMessages, message.message].slice(-100),
          };
        }

        case "PATTERN_LOCK_CHANGED": {
          const pattern = state.patterns[message.patternId];
          if (!pattern) return { lastAppliedSeq: message.seq };
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                lockedByUserId: message.lockedByUserId,
              },
            },
          };
        }

        case "VOICE_STATE_UPDATE": {
          const nextSpeaking =
            message.isInVoice && !message.isMuted ? message.isSpeaking : false;
          return {
            lastAppliedSeq: message.seq,
            presence: state.presence.map((user) =>
              user.userId === message.userId
                ? {
                  ...user,
                  isInVoice: message.isInVoice,
                  isMuted: message.isMuted,
                  isSpeaking: nextSpeaking,
                }
                : user,
            ),
          };
        }

        case "CHANNEL_ADD": {
          const nextChannel = message.channel;
          if (!nextChannel?.id || state.channels[nextChannel.id]) {
            return { lastAppliedSeq: message.seq };
          }
          const nextPatterns: Record<string, Pattern> = {};
          for (const [patternId, pattern] of Object.entries(state.patterns)) {
            nextPatterns[patternId] = {
              ...pattern,
              stepsByChannel: {
                ...pattern.stepsByChannel,
                [nextChannel.id]:
                  pattern.stepsByChannel[nextChannel.id] ?? createEmptySteps(pattern.lengthSteps),
              },
              notesByChannel: {
                ...pattern.notesByChannel,
                [nextChannel.id]: pattern.notesByChannel[nextChannel.id] ?? [],
              },
              reverbByChannel: {
                ...pattern.reverbByChannel,
                [nextChannel.id]: pattern.reverbByChannel[nextChannel.id] ?? nextChannel.reverbSend ?? 0,
              },
            };
          }
          return {
            lastAppliedSeq: message.seq,
            channels: {
              ...state.channels,
              [nextChannel.id]: nextChannel,
            },
            patterns: nextPatterns,
          };
        }

        case "CHANNEL_REMOVE": {
          if (!state.channels[message.channelId]) {
            return { lastAppliedSeq: message.seq };
          }
          const nextChannels = { ...state.channels };
          delete nextChannels[message.channelId];

          const nextPatterns: Record<string, Pattern> = {};
          for (const [patternId, pattern] of Object.entries(state.patterns)) {
            const nextSteps = { ...pattern.stepsByChannel };
            const nextNotes = { ...pattern.notesByChannel };
            const nextReverb = { ...pattern.reverbByChannel };
            delete nextSteps[message.channelId];
            delete nextNotes[message.channelId];
            delete nextReverb[message.channelId];
            nextPatterns[patternId] = {
              ...pattern,
              stepsByChannel: nextSteps,
              notesByChannel: nextNotes,
              reverbByChannel: nextReverb,
            };
          }

          const remainingMelodic = Object.values(nextChannels).find(
            (ch) => ch.kind === "piano" || ch.kind === "guitar" || ch.kind === "synth",
          );
          return {
            lastAppliedSeq: message.seq,
            channels: nextChannels,
            patterns: nextPatterns,
            selectedPianoChannelId:
              state.selectedPianoChannelId === message.channelId
                ? (remainingMelodic?.id ?? "")
                : state.selectedPianoChannelId,
          };
        }

        case "CHANNEL_REORDER": {
          const nextChannels: Record<string, Channel> = { ...state.channels };
          message.channelIds.forEach((id, idx) => {
            const existing = nextChannels[id];
            if (existing) {
              nextChannels[id] = { ...existing, order: idx };
            }
          });
          return {
            lastAppliedSeq: message.seq,
            channels: nextChannels,
          };
        }

        case "CHANNEL_VOLUME_UPDATE": {
          const channel = state.channels[message.channelId];
          if (!channel || !Number.isFinite(message.volume)) {
            return { lastAppliedSeq: message.seq };
          }
          const clampedVolume = Math.max(0, Math.min(1, message.volume));
          return {
            lastAppliedSeq: message.seq,
            channels: {
              ...state.channels,
              [message.channelId]: {
                ...channel,
                volume: clampedVolume,
              },
            },
          };
        }

        case "PATTERN_RENAME": {
          const pattern = state.patterns[message.patternId];
          const sanitized = message.name.trim().slice(0, MAX_NAME_LENGTH);
          if (!pattern || !sanitized) {
            return { lastAppliedSeq: message.seq };
          }
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                name: sanitized,
              },
            },
          };
        }

        case "SONG_RENAME": {
          return {
            lastAppliedSeq: message.seq,
            songTitle: getSongDisplayTitle(message.title.trim().slice(0, MAX_NAME_LENGTH)),
          };
        }

        case "EVENT_LOG_APPEND":
        case "WEBRTC_OFFER":
        case "WEBRTC_ANSWER":
        case "WEBRTC_ICE_CANDIDATE":
        case "ERROR":
          return state;
      }
    }),
}));