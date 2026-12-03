import { create } from "zustand";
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
} from "@prismdaw/shared";

function createEmptySteps(length = 16): Step[] {
  return Array.from({ length }, (_, index) => ({
    index,
    active: false,
    velocity: 0.85,
  }));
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

const DEFAULT_CHANNELS: Record<string, Channel> = {
  kick: {
    id: "kick",
    name: "Kick 808",
    kind: "kick",
    color: "#22d3ee",
    volume: 0.9,
    pan: 0,
    reverbSend: 0,
    muted: false,
    solo: false,
  },
  snare: {
    id: "snare",
    name: "Snare Clap",
    kind: "snare",
    color: "#f472b6",
    volume: 0.8,
    pan: 0,
    reverbSend: 0.1,
    muted: false,
    solo: false,
  },
  hihat: {
    id: "hihat",
    name: "Closed Hat",
    kind: "hihat",
    color: "#facc15",
    volume: 0.7,
    pan: 0.1,
    reverbSend: 0.05,
    muted: false,
    solo: false,
  },
  synth: {
    id: "synth",
    name: "Prism Lead",
    kind: "synth",
    color: "#a78bfa",
    volume: 0.75,
    pan: -0.05,
    reverbSend: 0.2,
    muted: false,
    solo: false,
    synthParams: {
      waveform: "sawtooth",
      attack: 0.01,
      decay: 0.18,
      sustain: 0.5,
      release: 0.25,
      cutoff: 2400,
      resonance: 3.5,
      detune: 8,
      gain: 0.75,
    },
  },
  piano: {
    id: "piano",
    name: "Prism Keys",
    kind: "piano",
    color: "#38bdf8",
    volume: 0.8,
    pan: -0.1,
    reverbSend: 0.25,
    muted: false,
    solo: false,
  },
  guitar: {
    id: "guitar",
    name: "Nylon Pluck",
    kind: "guitar",
    color: "#fb923c",
    volume: 0.8,
    pan: 0.1,
    reverbSend: 0.2,
    muted: false,
    solo: false,
  },
};

function createSeededSteps(activeIndices: number[], length = 16): Step[] {
  const activeSet = new Set(activeIndices);
  return Array.from({ length }, (_, index) => ({
    index,
    active: activeSet.has(index),
    velocity: 0.85,
  }));
}

const DEFAULT_PATTERNS: Record<string, Pattern> = {
  "pat-1": {
    id: "pat-1",
    name: "Pattern 1",
    color: "#8b5cf6",
    lengthSteps: 16,
    lockedByUserId: null,
    stepsByChannel: {
      kick: createSeededSteps([0, 4, 8, 12]),
      snare: createSeededSteps([4, 12]),
      hihat: createSeededSteps([0, 2, 4, 6, 8, 10, 12, 14]),
      synth: createEmptySteps(),
      piano: createEmptySteps(),
      guitar: createEmptySteps(),
    },
    notesByChannel: {
      piano: [
        { id: "note-1", midi: 60, startStep: 0, durationSteps: 3, velocity: 0.8 },  // C4
        { id: "note-2", midi: 64, startStep: 4, durationSteps: 3, velocity: 0.78 }, // E4
        { id: "note-3", midi: 67, startStep: 8, durationSteps: 3, velocity: 0.82 }, // G4
        { id: "note-4", midi: 71, startStep: 12, durationSteps: 4, velocity: 0.85 }, // B4
      ],
      guitar: [],
    },
  },
};

const DEFAULT_CLIPS: SongClip[] = [
  {
    id: "clip-init-1",
    patternId: "pat-1",
    trackIndex: 0,
    startBar: 0,
    lengthBars: 1,
  },
];

export interface JamStoreState {
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: SongClip[];
  transport: TransportState;
  shaderUniforms: ShaderUniforms;
  presence: PresenceUser[];
  chatMessages: ChatMessage[];
  connectionStatus: ConnectionStatus;
  localUserId: string;
  lastAppliedSeq: number;
  selectedPianoChannelId: string;
  lastNoteDurationSteps: number;
  setConnectionStatus: (status: ConnectionStatus) => void;
  connectRoom: (roomId: string) => void;
  disconnectRoom: () => void;
  togglePlay: () => void;
  pauseTransport: () => void;
  stopTransport: () => void;
  toggleLoop: () => void;
  setBpm: (bpm: number) => void;
  setMode: (mode: PlaybackMode) => void;
  setPlaybackMode: (mode: PlaybackMode) => void;
  setCurrentStep: (step: number) => void;
  toggleStep: (patternId: string, channelId: string, stepIndex: number) => void;
  createPattern: (name?: string) => void;
  selectPattern: (patternId: string) => void;
  setPatternLength: (patternId: string, lengthSteps: number) => void;
  setChannelReverbSend: (channelId: string, value: number) => void;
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
}

export const useJamStore = create<JamStoreState>((set) => ({
  channels: DEFAULT_CHANNELS,
  patterns: DEFAULT_PATTERNS,
  songClips: DEFAULT_CLIPS,
  transport: {
    isPlaying: false,
    bpm: 124,
    mode: "pattern",
    playbackMode: "pattern",
    currentStep: 0,
    currentBar: 0,
    songBar: 0,
    activePatternId: "pat-1",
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
  presence: [
    {
      userId: "local-host",
      displayName: "You (Host)",
      role: "HOST",
      color: "#22d3ee",
      activePatternId: "pat-1",
      isInVoice: false,
      isMuted: false,
      isSpeaking: false,
    },
  ],
  chatMessages: [],
  connectionStatus: "disconnected",
  localUserId: "local-host",
  lastAppliedSeq: 0,
  selectedPianoChannelId: "piano",
  lastNoteDurationSteps: 2,
  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),
  connectRoom: (roomId) => {
    // TODO(realtime): connect JamRoomSocket singleton to roomId and send ROOM_JOIN
    void roomId;
  },
  disconnectRoom: () => {
    // TODO(realtime): disconnect JamRoomSocket singleton and reset connectionStatus/lastAppliedSeq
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
      const clampedBpm = Math.max(40, Math.min(240, Math.round(bpm)));
      return {
        transport: {
          ...state.transport,
          bpm: clampedBpm,
        },
      };
    }),

  setMode: (mode) =>
    set((state) => {
      // TODO(state): switch scheduler playback mode and emit TRANSPORT_UPDATE
      return {
        transport: {
          ...state.transport,
          mode,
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
    })),

  setCurrentStep: (currentStep) =>
    set((state) => ({
      transport: {
        ...state.transport,
        currentStep,
      },
    })),

  toggleStep: (patternId, channelId, stepIndex) =>
    set((state) => {
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const channelSteps = pattern.stepsByChannel[channelId];
      if (!channelSteps || stepIndex < 0 || stepIndex >= channelSteps.length) {
        return state;
      }

      const updatedSteps = channelSteps.map((step, idx) =>
        idx === stepIndex ? { ...step, active: !step.active } : step
      );

      // TODO(realtime): emit PATTERN_STEP_TOGGLE over JamRoomSocket on Day 4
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
      };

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

      // TODO(realtime): emit PATTERN_LENGTH_UPDATE over JamRoomSocket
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
      const channel = state.channels[channelId];
      if (!channel) return state;

      const nextReverbSend = clampFinite(value, 0, 1, channel.reverbSend ?? 0);
      if (nextReverbSend === channel.reverbSend) return state;

      // TODO(realtime): emit CHANNEL_REVERB_UPDATE over JamRoomSocket
      return {
        channels: {
          ...state.channels,
          [channelId]: {
            ...channel,
            reverbSend: nextReverbSend,
          },
        },
      };
    }),

  upsertSongClip: (clip) =>
    set((state) => {
      const id = clip.id ?? createEntityId("clip");
      const nextClip: SongClip = {
        ...clip,
        id,
        trackIndex: Math.max(0, Math.floor(clip.trackIndex)),
        startBar: Math.max(0, Math.floor(clip.startBar)),
        lengthBars: Math.max(1, Math.floor(clip.lengthBars)),
      };

      // TODO(realtime): emit SONG_CLIP_UPSERT over JamRoomSocket
      const exists = state.songClips.some((c) => c.id === id);
      return {
        songClips: exists
          ? state.songClips.map((c) => (c.id === id ? nextClip : c))
          : [...state.songClips, nextClip],
      };
    }),

  deleteSongClip: (clipId) =>
    set((state) => {
      // TODO(realtime): emit SONG_CLIP_DELETE over JamRoomSocket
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

      // TODO(realtime): emit NOTE_UPSERT over JamRoomSocket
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
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const existingNotes = pattern.notesByChannel[channelId] ?? [];
      const updatedNotes = existingNotes.filter((n) => n.id !== noteId);

      // TODO(realtime): emit NOTE_DELETE over JamRoomSocket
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

      // TODO(realtime): emit throttled (e.g. 50-100ms) SHADER_UNIFORMS_UPDATE over JamRoomSocket
      return {
        shaderUniforms: nextUniforms,
      };
    }),

  sendChatMessage: (content) => {
    // TODO(realtime): emit CHAT_SEND via JamRoomSocket (server broadcasts authoritative CHAT_MESSAGE)
    void content;
  },

  applyServerMessage: (message) =>
    set((state) => {
      // TODO(state): reject stale out-of-order messages where "seq" in message && message.seq <= state.lastAppliedSeq
      // TODO(state): guard against echo loops when "senderId" in message && message.senderId === state.localUserId
      switch (message.type) {
        case "ROOM_SNAPSHOT":
          // TODO(state): hydrate channels, patterns, songClips, transport, shaderUniforms, presence, chatMessages, and lastAppliedSeq from message.snapshot
          return state;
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
          // TODO(state): apply authoritative DAW/shader delta directly to store slices without re-emitting to JamRoomSocket and advance lastAppliedSeq
          return state;
        case "PRESENCE_UPDATE":
          // TODO(state): replace presence list with message.users and advance lastAppliedSeq
          return state;
        case "CHAT_MESSAGE":
          // TODO(state): append message.message to chatMessages (deduping by id) and advance lastAppliedSeq
          return state;
        case "PATTERN_LOCK_CHANGED":
        case "EVENT_LOG_APPEND":
        case "WEBRTC_OFFER":
        case "WEBRTC_ANSWER":
        case "WEBRTC_ICE_CANDIDATE":
        case "ERROR":
          return state;
      }
    }),
}));
