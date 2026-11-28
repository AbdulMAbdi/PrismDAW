import { create } from "zustand";
import type {
  Channel,
  ChatMessage,
  Pattern,
  PlaybackMode,
  PresenceUser,
  ServerMessage,
  ShaderUniforms,
  SongClip,
  Step,
  TransportState,
} from "@prismdaw/shared";

function createEmptySteps(length = 16): Step[] {
  return Array.from({ length }, (_, index) => ({
    index,
    active: false,
    velocity: 0.85,
  }));
}

const DEFAULT_CHANNELS: Record<string, Channel> = {
  kick: {
    id: "kick",
    name: "Kick 808",
    kind: "kick",
    color: "#22d3ee",
    volume: 0.9,
    pan: 0,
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
};

const DEFAULT_PATTERNS: Record<string, Pattern> = {
  "pat-1": {
    id: "pat-1",
    name: "Pattern 1",
    color: "#8b5cf6",
    lengthSteps: 16,
    lockedByUserId: null,
    stepsByChannel: {
      kick: createEmptySteps(),
      snare: createEmptySteps(),
      hihat: createEmptySteps(),
      synth: createEmptySteps(),
    },
  },
};

const DEFAULT_CLIPS: Record<string, SongClip> = {
  "clip-1": {
    id: "clip-1",
    patternId: "pat-1",
    trackIndex: 0,
    startBar: 0,
    lengthBars: 2,
  },
};

export interface JamStoreState {
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: Record<string, SongClip>;
  transport: TransportState;
  shaderUniforms: ShaderUniforms;
  presence: PresenceUser[];
  chatMessages: ChatMessage[];
  togglePlay: () => void;
  setBpm: (bpm: number) => void;
  setMode: (mode: PlaybackMode) => void;
  toggleStep: (patternId: string, channelId: string, stepIndex: number) => void;
  upsertSongClip: (clip: SongClip) => void;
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
    currentStep: 0,
    currentBar: 0,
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

  togglePlay: () =>
    set((state) => {
      // TODO(state): coordinate LookaheadScheduler start/stop and broadcast TRANSPORT_UPDATE
      return {
        transport: {
          ...state.transport,
          isPlaying: !state.transport.isPlaying,
        },
      };
    }),

  setBpm: (bpm) =>
    set((state) => {
      // TODO(state): clamp BPM, update LookaheadScheduler, and emit TRANSPORT_UPDATE
      return {
        transport: {
          ...state.transport,
          bpm,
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

  toggleStep: (patternId, channelId, stepIndex) => {
    // TODO(state): apply optimistic step toggle and emit PATTERN_STEP_TOGGLE over JamRoomSocket
    void patternId;
    void channelId;
    void stepIndex;
  },

  upsertSongClip: (clip) => {
    // TODO(state): validate track/bar placement and emit SONG_CLIP_UPSERT
    void clip;
  },

  updateShaderUniforms: (patch) =>
    set((state) => {
      // TODO(state): emit SHADER_UNIFORMS_UPDATE throttled for multiplayer sync
      return {
        shaderUniforms: {
          ...state.shaderUniforms,
          ...patch,
        },
      };
    }),

  sendChatMessage: (content) => {
    // TODO(state): emit CHAT_SEND via JamRoomSocket
    void content;
  },

  applyServerMessage: (message) => {
    // TODO(state): reconcile authoritative ServerMessage diffs and sequence numbers into store slices
    void message;
  },
}));
