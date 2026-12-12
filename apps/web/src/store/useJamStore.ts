import { create } from "zustand";
import {
  clampMixerTrack,
  clampPianoMidi,
  cloneChannelMap,
  createDefaultMixerState,
  createMixerEffectSlot,
  normalizeMixerEffectSlot,
  normalizeMixerState,
  normalizePianoNoteTiming,
  PIANO_ROLL_MIN_STEP_SIZE,
  roundStep,
  createDefaultChannels,
  createDefaultRoomSnapshot,
  createEmptySteps,
  DEFAULT_CHANNEL_VOLUME,
  DEFAULT_SONG_TITLE,
  getSongDisplayTitle,
  INSTRUMENT_CATALOG,
  isMelodicChannel,
  MIXER_MAX_FX_SLOTS,
  normalizeRoomSnapshot,
  resolveChannelPatternVolume,
  resolvePatternChannels,
} from "@prismdaw/shared";
import type {
  BoothClip,
  BoothFilterType,
  Channel,
  ChatMessage,
  ClientMessage,
  ConnectionStatus,
  MixerEffectSlot,
  MixerInsert,
  MixerPluginType,
  MixerState,
  Pattern,
  PianoNote,
  PlaybackMode,
  PresenceUser,
  RoomSnapshot,
  ServerMessage,
  ShaderPresetId,
  ShaderUniforms,
  SongClip,
  Step,
  TransportState,
  ValidateProducerNameResult,
} from "@prismdaw/shared";
import { clearBoothBuffers, deleteBoothBuffer } from "@/audio/boothCapture";
import { getJamRoomSocket, type ConnectOptions } from "@/realtime/jamRoomSocket";
import { hasMusicalContent, type RoomDraftPayload } from "@/realtime/roomDraftStorage";
import { getOrCreateSessionIdentity, saveProducerName } from "@/realtime/sessionIdentity";

const SHADER_EMIT_THROTTLE_MS = 75;
const VOLUME_EMIT_THROTTLE_MS = 75;
const MIN_CHANNELS = 1;
const MAX_CHANNELS = 16;
const MAX_NAME_LENGTH = 48;

const initialSnapshot = createDefaultRoomSnapshot();

function isLocalUserSpectator(state: {
  presence: PresenceUser[];
  localUserId: string;
}): boolean {
  return state.presence.find((u) => u.userId === state.localUserId)?.role === "SPECTATOR";
}

let shaderThrottleTimer: ReturnType<typeof setTimeout> | null = null;
let pendingShaderPatch: Partial<ShaderUniforms> | null = null;

const volumeThrottleTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingVolumeByKey = new Map<string, { patternId: string; channelId: string; volume: number }>();

function emitClientMessage(message: ClientMessage): void {
  const socket = getJamRoomSocket();
  const status = socket.getStatus();
  if (status === "connected" || status === "connecting" || status === "reconnecting") {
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

function emitThrottledChannelVolume(
  patternId: string,
  channelId: string,
  volume: number,
): void {
  const key = `${patternId}:${channelId}`;
  pendingVolumeByKey.set(key, { patternId, channelId, volume });
  if (volumeThrottleTimers.has(key)) return;

  const timer = setTimeout(() => {
    volumeThrottleTimers.delete(key);
    const latest = pendingVolumeByKey.get(key);
    pendingVolumeByKey.delete(key);
    if (latest) {
      emitClientMessage({
        type: "CHANNEL_VOLUME_UPDATE",
        patternId: latest.patternId,
        channelId: latest.channelId,
        volume: latest.volume,
      });
    }
  }, VOLUME_EMIT_THROTTLE_MS);

  volumeThrottleTimers.set(key, timer);
}

function clearPendingNetworkTimers(): void {
  if (shaderThrottleTimer !== null) {
    clearTimeout(shaderThrottleTimer);
    shaderThrottleTimer = null;
  }
  pendingShaderPatch = null;

  for (const timer of volumeThrottleTimers.values()) {
    clearTimeout(timer);
  }
  volumeThrottleTimers.clear();
  pendingVolumeByKey.clear();
}

function createEntityId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function createNoteId(): string {
  return `note-${crypto.randomUUID().slice(0, 8)}`;
}

function clampFinite(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

function sanitizeLabel(value: string, fallback: string): string {
  const trimmed = value.trim().slice(0, MAX_NAME_LENGTH);
  return trimmed.length > 0 ? trimmed : fallback;
}

function disambiguateChannelName(
  baseLabel: string,
  existingChannels: Record<string, Channel>,
): string {
  const existingNames = new Set(
    Object.values(existingChannels).map((ch) => ch.name.trim().toLowerCase()),
  );
  if (!existingNames.has(baseLabel.toLowerCase())) {
    return baseLabel;
  }
  let suffix = 2;
  while (existingNames.has(`${baseLabel} ${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${baseLabel} ${suffix}`;
}

function normalizeChannelOrderIds(
  channelIds: string[],
  channels: Record<string, Channel>,
): string[] {
  const currentKeys = Object.keys(channels);
  const seen = new Set<string>();
  const ordered: string[] = [];

  for (const id of channelIds) {
    if (channels[id] && !seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  for (const id of currentKeys) {
    if (!seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  return ordered;
}

function findFallbackPianoChannelId(
  channels: Record<string, Channel>,
  excludedId?: string,
): string {
  const sorted = Object.values(channels)
    .filter((ch) => ch.id !== excludedId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const melodic = sorted.find((ch) => isMelodicChannel(ch));
  return melodic?.id ?? sorted[0]?.id ?? "";
}

function computeFilledSteps(
  steps: Step[],
  stepInterval: number,
  offset = 0,
): { updatedSteps: Step[]; changedIndices: number[] } {
  const safeInterval = Math.max(1, Math.floor(stepInterval));
  const safeOffset = ((Math.floor(offset) % safeInterval) + safeInterval) % safeInterval;
  const changedIndices: number[] = [];

  const updatedSteps = steps.map((step, idx) => {
    const shouldBeActive = idx >= safeOffset && (idx - safeOffset) % safeInterval === 0;
    if (!shouldBeActive || step.active) {
      return step;
    }
    changedIndices.push(idx);
    return {
      ...step,
      active: true,
    };
  });

  return { updatedSteps, changedIndices };
}

const VALID_SHADER_PRESETS = new Set<ShaderPresetId>([
  "prism-wave",
  "neon-tunnel",
  "plasma-grid",
  "void-pulse",
]);

const PATTERN_COLORS = ["#8b5cf6", "#06b6d4", "#10b981", "#f59e0b", "#ec4899"] as const;

const VALID_BOOTH_FILTERS = new Set<BoothFilterType>([
  "none",
  "lowpass",
  "bandpass",
  "highpass",
]);

function normalizeBoothClip(clip: BoothClip): BoothClip {
  const safeDuration = Math.max(0.05, Number.isFinite(clip.durationSec) ? clip.durationSec : 0.05);
  const trimStartSec = clampFinite(clip.trimStartSec, 0, Math.max(0, safeDuration - 0.05), 0);
  const trimEndSec = clampFinite(
    clip.trimEndSec,
    trimStartSec + 0.05,
    safeDuration,
    safeDuration,
  );
  return {
    ...clip,
    name: sanitizeLabel(clip.name, "Booth Take"),
    durationSec: safeDuration,
    startBar: Math.max(0, Math.floor(Number.isFinite(clip.startBar) ? clip.startBar : 0)),
    startOffsetSec: clampFinite(clip.startOffsetSec, 0, 120, 0),
    trimStartSec,
    trimEndSec,
    gain: clampFinite(clip.gain, 0, 1.5, 1),
    reverbSend: clampFinite(clip.reverbSend, 0, 1, 0),
    reversed: Boolean(clip.reversed),
    playbackRate: clampFinite(clip.playbackRate, 0.5, 1.5, 1),
    filterType: VALID_BOOTH_FILTERS.has(clip.filterType) ? clip.filterType : "none",
    filterFrequency: clampFinite(clip.filterFrequency, 80, 12000, 2400),
  };
}

export interface JamStoreState {
  songTitle: string;
  channels: Record<string, Channel>;
  patterns: Record<string, Pattern>;
  songClips: SongClip[];
  boothClips: BoothClip[];
  boothArmed: boolean;
  boothRecording: boolean;
  boothProcessing: boolean;
  boothCleanMic: boolean;
  boothTargetDurationSec: number | null;
  boothStatus: string | null;
  boothError: string | null;
  /** When non-null, clicking an empty SongGrid cell places this BoothClip instead of a pattern. */
  activeSongBrushBoothClipId: string | null;
  transport: TransportState;
  shaderUniforms: ShaderUniforms;
  mixer: MixerState;
  isMixerOpen: boolean;
  selectedMixerInsertId: number;
  presence: PresenceUser[];
  chatMessages: ChatMessage[];
  connectionStatus: ConnectionStatus;
  hostUserId: string | null;
  activeRoomId: string | null;
  localUserId: string;
  lastAppliedSeq: number;
  selectedPianoChannelId: string;
  selectedLiveChannelId: string;
  pianoRollSnapStep: number;
  qwertyKeysEnabled: boolean;
  qwertyOctave: number;
  isNoteRecArmed: boolean;
  noteRecMode: "grow" | "loop";
  metronomeEnabled: boolean;
  countInEnabled: boolean;
  countInBeat: number | null;
  activeLiveMidiNotes: number[];
  inProgressRecordedNotes: Array<{ midi: number; startStep: number; velocity: number }>;
  lastNoteDurationSteps: number;
  setSelectedLiveChannelId: (channelId: string) => void;
  setPianoRollSnapStep: (snapStep: number) => void;
  toggleQwertyKeys: () => void;
  setQwertyOctave: (octave: number) => void;
  toggleNoteRecArmed: () => void;
  setNoteRecMode: (mode: "grow" | "loop") => void;
  toggleMetronome: () => void;
  toggleCountIn: () => void;
  setCountInBeat: (beat: number | null) => void;
  setLiveVisualState: (
    heldNotes: number[],
    inProgress: Array<{ midi: number; startStep: number; velocity: number }>,
  ) => void;
  commitRecordedPercussionStep: (
    patternId: string,
    channelId: string,
    stepIndex: number,
    velocity: number,
  ) => void;
  commitRecordedPianoNote: (
    patternId: string,
    channelId: string,
    note: Omit<PianoNote, "id">,
  ) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  setActiveRoomId: (roomId: string | null) => void;
  setLocalUserId: (userId: string) => void;
  updateLocalDisplayName: (rawName: string) => ValidateProducerNameResult;
  hydrateFromLocalDraft: (roomId: string, draft: RoomDraftPayload) => void;
  loadProjectSnapshot: (snapshot: RoomSnapshot) => void;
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
  fillEveryNSteps: (
    patternId: string,
    channelId: string,
    stepInterval: number,
    offset?: number,
  ) => void;
  createPattern: (name?: string) => void;
  selectPattern: (patternId: string) => void;
  setPatternLength: (patternId: string, lengthSteps: number) => void;
  setChannelReverbSend: (channelId: string, value: number) => void;
  addChannel: (instrumentId: string, patternId?: string) => void;
  removeChannel: (channelId: string, patternId?: string) => void;
  reorderChannels: (channelIds: string[], patternId?: string) => void;
  setChannelVolume: (channelId: string, volume: number, patternId?: string) => void;
  setChannelMixerTrack: (channelId: string, mixerTrack: number, patternId?: string) => void;
  toggleMixerOpen: () => void;
  setMixerOpen: (open: boolean) => void;
  selectMixerInsert: (insertId: number) => void;
  updateMixerInsert: (
    insertId: number,
    patch: Partial<Pick<MixerInsert, "name" | "volume" | "pan" | "muted" | "solo">>,
  ) => void;
  addMixerEffect: (insertId: number, type: MixerPluginType) => void;
  removeMixerEffect: (insertId: number, effectId: string) => void;
  toggleMixerEffect: (insertId: number, effectId: string) => void;
  updateMixerEffectParams: (
    insertId: number,
    effectId: string,
    paramsPatch: Record<string, unknown>,
  ) => void;
  renamePattern: (patternId: string, name: string) => void;
  renameSong: (title: string) => void;
  selectPianoChannel: (channelId: string) => void;
  upsertPianoNote: (
    patternId: string,
    channelId: string,
    note: Omit<PianoNote, "id"> & { id?: string },
  ) => void;
  deletePianoNote: (patternId: string, channelId: string, noteId: string) => void;
  upsertSongClip: (clip: Omit<SongClip, "id"> & { id?: string }) => void;
  deleteSongClip: (clipId: string) => void;
  setSongBar: (songBar: number) => void;
  updateShaderUniforms: (patch: Partial<ShaderUniforms>) => void;
  sendChatMessage: (content: string) => void;
  // v1.5 Minimal Booth actions (AudioBuffers stay in runtime boothCapture registry)
  setBoothArmed: (armed: boolean) => void;
  setBoothRecording: (recording: boolean) => void;
  setBoothProcessing: (processing: boolean) => void;
  setBoothCleanMic: (cleanMic: boolean) => void;
  setBoothTargetDurationSec: (durationSec: number | null) => void;
  setBoothStatus: (status: string | null, error?: string | null) => void;
  setActiveSongBrushBoothClipId: (clipId: string | null) => void;
  addBoothClip: (clip: BoothClip) => void;
  updateBoothClip: (clipId: string, patch: Partial<Omit<BoothClip, "id">>) => void;
  removeBoothClip: (clipId: string) => void;
  clearBoothClips: () => void;
  applyServerMessage: (message: ServerMessage) => void;
}

export const useJamStore = create<JamStoreState>((set) => ({
  songTitle: getSongDisplayTitle(initialSnapshot.songTitle),
  channels: initialSnapshot.channels,
  patterns: initialSnapshot.patterns,
  songClips: initialSnapshot.songClips,
  boothClips: [],
  boothArmed: false,
  boothRecording: false,
  boothProcessing: false,
  boothCleanMic: true,
  boothTargetDurationSec: null,
  boothStatus: null,
  boothError: null,
  activeSongBrushBoothClipId: null,
  transport: initialSnapshot.transport,
  shaderUniforms: initialSnapshot.shaderUniforms,
  mixer: createDefaultMixerState(),
  isMixerOpen: false,
  selectedMixerInsertId: 0,
  presence: [],
  chatMessages: [],
  connectionStatus: "disconnected",
  hostUserId: initialSnapshot.hostUserId ?? null,
  activeRoomId: null,
  localUserId: "",
  lastAppliedSeq: 0,
  selectedPianoChannelId: "piano",
  selectedLiveChannelId: "piano",
  pianoRollSnapStep: 1,
  qwertyKeysEnabled: false,
  qwertyOctave: 3,
  isNoteRecArmed: false,
  noteRecMode: "grow",
  metronomeEnabled: false,
  countInEnabled: true,
  countInBeat: null,
  activeLiveMidiNotes: [],
  inProgressRecordedNotes: [],
  lastNoteDurationSteps: 2,

  setSelectedLiveChannelId: (selectedLiveChannelId) => set({ selectedLiveChannelId }),
  setPianoRollSnapStep: (pianoRollSnapStep) => set({ pianoRollSnapStep }),
  toggleQwertyKeys: () => set((state) => ({ qwertyKeysEnabled: !state.qwertyKeysEnabled })),
  setQwertyOctave: (octave) =>
    set({
      qwertyOctave: Math.max(2, Math.min(6, Math.round(Number.isFinite(octave) ? octave : 3))),
    }),
  toggleNoteRecArmed: () => set((state) => ({ isNoteRecArmed: !state.isNoteRecArmed })),
  setNoteRecMode: (noteRecMode) => set({ noteRecMode }),
  toggleMetronome: () => set((state) => ({ metronomeEnabled: !state.metronomeEnabled })),
  toggleCountIn: () => set((state) => ({ countInEnabled: !state.countInEnabled })),
  setCountInBeat: (countInBeat) => set({ countInBeat }),
  setLiveVisualState: (activeLiveMidiNotes, inProgressRecordedNotes) =>
    set({ activeLiveMidiNotes, inProgressRecordedNotes }),

  commitRecordedPercussionStep: (patternId, channelId, stepIndex, velocity) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const channelSteps = pattern.stepsByChannel[channelId];
      if (!channelSteps || stepIndex < 0 || stepIndex >= channelSteps.length) {
        return state;
      }

      const safeVel = clampFinite(velocity, 0.05, 1, 0.85);
      const updatedSteps = channelSteps.map((step, idx) =>
        idx === stepIndex ? { ...step, active: true, velocity: safeVel } : step,
      );

      emitClientMessage({
        type: "PATTERN_STEP_TOGGLE",
        patternId,
        channelId,
        stepIndex,
        active: true,
        velocity: safeVel,
      });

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

  commitRecordedPianoNote: (patternId, channelId, note) => {
    const state = useJamStore.getState();
    const pattern = state.patterns[patternId];
    if (!pattern) return;
    const timing = normalizePianoNoteTiming(note.startStep, note.durationSteps, pattern.lengthSteps);
    const clampedMidi = clampPianoMidi(note.midi);
    const existingNotes = pattern.notesByChannel[channelId] ?? [];
    // Deduplicate: replace existing note at the exact same (startStep, midi) instead of stacking
    const duplicate = existingNotes.find(
      (n) => n.midi === clampedMidi && Math.abs(n.startStep - timing.startStep) < 0.002,
    );
    state.upsertPianoNote(patternId, channelId, {
      ...note,
      id: duplicate?.id,
      midi: clampedMidi,
      startStep: timing.startStep,
      durationSteps: timing.durationSteps,
    });
  },

  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),
  setActiveRoomId: (activeRoomId) => set({ activeRoomId }),
  setLocalUserId: (localUserId) => set({ localUserId }),

  hydrateFromLocalDraft: (roomId, draft) =>
    set((state) => {
      const fallbackPatternId = Object.keys(draft.patterns)[0] ?? null;
      const validPianoChannel = draft.channels[state.selectedPianoChannelId]
        ? state.selectedPianoChannelId
        : findFallbackPianoChannelId(draft.channels);

      return {
        activeRoomId: roomId,
        songTitle: getSongDisplayTitle(draft.songTitle),
        channels: draft.channels,
        patterns: draft.patterns,
        songClips: draft.songClips,
        transport: {
          ...state.transport,
          ...draft.transport,
          isPlaying: false,
          currentStep: 0,
          songBar: 0,
          activePatternId:
            draft.transport.activePatternId && draft.patterns[draft.transport.activePatternId]
              ? draft.transport.activePatternId
              : fallbackPatternId,
        },
        shaderUniforms: draft.shaderUniforms,
        mixer: normalizeMixerState(draft.mixer),
        selectedPianoChannelId: validPianoChannel,
      };
    }),

  loadProjectSnapshot: (rawSnapshot) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;

      const snap = normalizeRoomSnapshot(rawSnapshot);
      const sortedChannelEntries = Object.entries(snap.channels).sort(
        ([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0),
      );
      const normalizedChannels: Record<string, Channel> = {};
      sortedChannelEntries.forEach(([id, ch], idx) => {
        normalizedChannels[id] = { ...ch, order: idx };
      });

      const firstPatternKey = Object.keys(snap.patterns)[0] ?? null;
      const nextActivePatternId =
        snap.transport.activePatternId && snap.patterns[snap.transport.activePatternId]
          ? snap.transport.activePatternId
          : firstPatternKey;
      const nextSongTitle = getSongDisplayTitle(snap.songTitle ?? DEFAULT_SONG_TITLE);
      const nextTransport: TransportState = {
        ...state.transport,
        ...snap.transport,
        isPlaying: false,
        currentStep: 0,
        songBar: 0,
        activePatternId: nextActivePatternId,
      };
      const validPianoChannel = normalizedChannels[state.selectedPianoChannelId]
        ? state.selectedPianoChannelId
        : findFallbackPianoChannelId(normalizedChannels);

      const nextMixer = normalizeMixerState(snap.mixer);
      emitClientMessage({
        type: "ROOM_STATE_REPLACE",
        snapshot: {
          songTitle: nextSongTitle,
          channels: normalizedChannels,
          patterns: snap.patterns,
          songClips: snap.songClips,
          transport: nextTransport,
          shaderUniforms: snap.shaderUniforms,
          mixer: nextMixer,
        },
      });

      return {
        songTitle: nextSongTitle,
        channels: normalizedChannels,
        patterns: snap.patterns,
        songClips: snap.songClips,
        transport: nextTransport,
        shaderUniforms: snap.shaderUniforms,
        mixer: nextMixer,
        chatMessages: snap.chatMessages ?? state.chatMessages,
        selectedPianoChannelId: validPianoChannel,
        lastAppliedSeq: state.lastAppliedSeq + 1,
      };
    }),

  updateLocalDisplayName: (rawName) => {
    const result = saveProducerName(rawName);
    if (!result.valid) {
      return result;
    }

    set((state) => {
      const hasLocalPresence = state.presence.some((u) => u.userId === state.localUserId);
      if (!hasLocalPresence) {
        return state;
      }
      return {
        presence: state.presence.map((u) =>
          u.userId === state.localUserId ? { ...u, displayName: result.value } : u,
        ),
      };
    });

    emitClientMessage({
      type: "PRESENCE_UPDATE",
      patch: { displayName: result.value },
    });

    return result;
  },

  connectRoom: (roomId, options) => {
    const socket = getJamRoomSocket();
    const identity = getOrCreateSessionIdentity();
    const userId = options?.userId ?? identity.userId;
    const displayName = options?.displayName ?? identity.displayName;

    set({
      connectionStatus: "connecting",
      activeRoomId: roomId,
      localUserId: userId,
      lastAppliedSeq: 0,
    });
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
    clearPendingNetworkTimers();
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
      if (isLocalUserSpectator(state)) return state;
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const channelSteps = pattern.stepsByChannel[channelId];
      if (!channelSteps || stepIndex < 0 || stepIndex >= channelSteps.length) {
        return state;
      }

      const updatedSteps = channelSteps.map((step, idx) =>
        idx === stepIndex ? { ...step, active: !step.active } : step,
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

  fillEveryNSteps: (patternId, channelId, stepInterval, offset = 0) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      if (!Number.isFinite(stepInterval) || stepInterval < 1) return state;

      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const channelSteps = pattern.stepsByChannel[channelId];
      if (!channelSteps || channelSteps.length === 0) return state;

      const { updatedSteps, changedIndices } = computeFilledSteps(
        channelSteps,
        stepInterval,
        offset,
      );
      if (changedIndices.length === 0) return state;

      for (const stepIndex of changedIndices) {
        const step = updatedSteps[stepIndex];
        if (step) {
          emitClientMessage({
            type: "PATTERN_STEP_TOGGLE",
            patternId,
            channelId,
            stepIndex,
            active: step.active,
            velocity: step.velocity,
          });
        }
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
      const patternName = sanitizeLabel(name ?? "", `Pattern ${index + 1}`);
      const color = PATTERN_COLORS[index % PATTERN_COLORS.length] ?? "#8b5cf6";
      const lengthSteps = 16;

      const activePattern = state.transport.activePatternId
        ? state.patterns[state.transport.activePatternId]
        : undefined;
      const sourceChannels = activePattern
        ? resolvePatternChannels(activePattern, state.channels)
        : Object.keys(state.channels).length > 0
          ? state.channels
          : createDefaultChannels();
      const clonedChannels = cloneChannelMap(sourceChannels);

      const stepsByChannel: Record<string, Step[]> = {};
      const notesByChannel: Record<string, PianoNote[]> = {};
      const reverbByChannel: Record<string, number> = {};
      const volumeByChannel: Record<string, number> = {};

      for (const [channelId, channel] of Object.entries(clonedChannels)) {
        stepsByChannel[channelId] = createEmptySteps(lengthSteps);
        if (isMelodicChannel(channel)) {
          notesByChannel[channelId] = [];
        }
        reverbByChannel[channelId] = 0;
        volumeByChannel[channelId] = DEFAULT_CHANNEL_VOLUME;
        clonedChannels[channelId] = {
          ...channel,
          volume: DEFAULT_CHANNEL_VOLUME,
          reverbSend: 0,
        };
      }

      const newPattern: Pattern = {
        id,
        name: patternName,
        color,
        lengthSteps,
        lockedByUserId: null,
        channels: clonedChannels,
        stepsByChannel,
        notesByChannel,
        reverbByChannel,
        volumeByChannel,
      };
      emitClientMessage({
        type: "PATTERN_UPSERT",
        pattern: newPattern,
      });
      return {
        channels: cloneChannelMap(clonedChannels),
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
      const targetPattern = state.patterns[patternId];
      if (!targetPattern) return state;
      const nextPatternChannels = cloneChannelMap(
        resolvePatternChannels(targetPattern, state.channels),
      );
      const validPianoChannel = nextPatternChannels[state.selectedPianoChannelId]
        ? state.selectedPianoChannelId
        : findFallbackPianoChannelId(nextPatternChannels);

      emitClientMessage({
        type: "PRESENCE_UPDATE",
        patch: { activePatternId: patternId },
      });
      return {
        channels: nextPatternChannels,
        selectedPianoChannelId: validPianoChannel,
        activeSongBrushBoothClipId: null,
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
          .map((note) => {
            const timing = normalizePianoNoteTiming(
              note.startStep,
              note.durationSteps,
              nextLength,
            );
            return {
              ...note,
              startStep: timing.startStep,
              durationSteps: timing.durationSteps,
            };
          });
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

      const currentPatternChannels = pattern.channels
        ? {
          ...pattern.channels,
          ...(pattern.channels[channelId]
            ? {
              [channelId]: {
                ...pattern.channels[channelId]!,
                reverbSend: nextReverbSend,
              },
            }
            : {}),
        }
        : undefined;

      emitClientMessage({
        type: "CHANNEL_REVERB_UPDATE",
        patternId,
        channelId,
        reverbSend: nextReverbSend,
      });
      return {
        channels: currentPatternChannels ? cloneChannelMap(currentPatternChannels) : state.channels,
        patterns: {
          ...state.patterns,
          [patternId]: {
            ...pattern,
            ...(currentPatternChannels ? { channels: currentPatternChannels } : {}),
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
      const activePattern = state.transport.activePatternId
        ? state.patterns[state.transport.activePatternId]
        : undefined;
      const activeChannels = resolvePatternChannels(activePattern, state.channels);
      if (!activeChannels[channelId]) return state;
      return { selectedPianoChannelId: channelId, selectedLiveChannelId: channelId };
    }),

  upsertPianoNote: (patternId, channelId, note) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const pattern = state.patterns[patternId];
      if (!pattern) return state;
      const timing = normalizePianoNoteTiming(
        note.startStep,
        note.durationSteps,
        pattern.lengthSteps,
      );
      const resolvedNote: PianoNote = {
        ...note,
        id: note.id ?? createNoteId(),
        midi: clampPianoMidi(note.midi),
        startStep: timing.startStep,
        durationSteps: timing.durationSteps,
      };
      const existingNotes = pattern.notesByChannel[channelId] ?? [];
      const alreadyExists = existingNotes.some((n) => n.id === resolvedNote.id);

      const updatedNotes = alreadyExists
        ? existingNotes.map((n) => (n.id === resolvedNote.id ? resolvedNote : n))
        : [...existingNotes, resolvedNote];

      emitClientMessage({ type: "NOTE_UPSERT", patternId, channelId, note: resolvedNote });
      return {
        lastNoteDurationSteps: roundStep(
          Math.max(PIANO_ROLL_MIN_STEP_SIZE, Math.min(pattern.lengthSteps, resolvedNote.durationSteps)),
        ),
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

  setBoothArmed: (boothArmed) => set({ boothArmed }),
  setBoothRecording: (boothRecording) => set({ boothRecording }),
  setBoothProcessing: (boothProcessing) => set({ boothProcessing }),
  setBoothCleanMic: (boothCleanMic) => set({ boothCleanMic }),
  setBoothTargetDurationSec: (boothTargetDurationSec) => set({ boothTargetDurationSec }),
  setBoothStatus: (boothStatus, boothError = null) => set({ boothStatus, boothError }),
  setActiveSongBrushBoothClipId: (clipId) =>
    set((state) => {
      if (clipId === null) {
        return { activeSongBrushBoothClipId: null };
      }
      const exists = state.boothClips.some((c) => c.id === clipId);
      return exists ? { activeSongBrushBoothClipId: clipId } : state;
    }),

  addBoothClip: (clip) =>
    set((state) => {
      const normalized = normalizeBoothClip(clip);
      const exists = state.boothClips.some((c) => c.id === normalized.id);
      return {
        boothClips: exists
          ? state.boothClips.map((c) => (c.id === normalized.id ? normalized : c))
          : [...state.boothClips, normalized],
      };
    }),

  updateBoothClip: (clipId, patch) =>
    set((state) => {
      const existing = state.boothClips.find((c) => c.id === clipId);
      if (!existing) return state;
      const updated = normalizeBoothClip({ ...existing, ...patch, id: clipId });
      return {
        boothClips: state.boothClips.map((c) => (c.id === clipId ? updated : c)),
      };
    }),

  removeBoothClip: (clipId) => {
    deleteBoothBuffer(clipId);
    set((state) => {
      const removedSongClips = state.songClips.filter(
        (c) => c.kind === "booth" && c.boothClipId === clipId,
      );
      for (const songClip of removedSongClips) {
        emitClientMessage({ type: "SONG_CLIP_DELETE", clipId: songClip.id });
      }
      return {
        boothClips: state.boothClips.filter((c) => c.id !== clipId),
        songClips: state.songClips.filter(
          (c) => !(c.kind === "booth" && c.boothClipId === clipId),
        ),
        activeSongBrushBoothClipId:
          state.activeSongBrushBoothClipId === clipId ? null : state.activeSongBrushBoothClipId,
      };
    });
  },

  clearBoothClips: () => {
    clearBoothBuffers();
    set((state) => {
      const removedSongClips = state.songClips.filter((c) => c.kind === "booth");
      for (const songClip of removedSongClips) {
        emitClientMessage({ type: "SONG_CLIP_DELETE", clipId: songClip.id });
      }
      return {
        boothClips: [],
        songClips: state.songClips.filter((c) => c.kind !== "booth"),
        activeSongBrushBoothClipId: null,
        boothRecording: false,
        boothProcessing: false,
        boothTargetDurationSec: null,
        boothStatus: null,
        boothError: null,
      };
    });
  },

  addChannel: (instrumentId, patternId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const targetPatternId = patternId ?? state.transport.activePatternId;
      const targetPattern = targetPatternId ? state.patterns[targetPatternId] : undefined;
      if (!targetPattern || !targetPatternId) return state;

      const currentPatternChannels = cloneChannelMap(
        resolvePatternChannels(targetPattern, state.channels),
      );
      if (Object.keys(currentPatternChannels).length >= MAX_CHANNELS) return state;

      const preset = INSTRUMENT_CATALOG.find((item) => item.id === instrumentId);
      if (!preset) return state;

      const channelId = createEntityId(preset.id);
      const nextOrder = Object.keys(currentPatternChannels).length;
      const channelName = disambiguateChannelName(preset.label, currentPatternChannels);

      const channel: Channel = {
        id: channelId,
        instrumentId: preset.id,
        name: channelName,
        kind: preset.kind,
        color: preset.defaultColor,
        volume: DEFAULT_CHANNEL_VOLUME,
        pan: 0,
        reverbSend: 0,
        muted: false,
        solo: false,
        order: nextOrder,
      };

      const nextPatternChannels: Record<string, Channel> = {
        ...currentPatternChannels,
        [channelId]: channel,
      };

      const updatedPattern: Pattern = {
        ...targetPattern,
        channels: nextPatternChannels,
        stepsByChannel: {
          ...targetPattern.stepsByChannel,
          [channelId]: createEmptySteps(targetPattern.lengthSteps),
        },
        notesByChannel: {
          ...targetPattern.notesByChannel,
          [channelId]: [],
        },
        reverbByChannel: {
          ...targetPattern.reverbByChannel,
          [channelId]: 0,
        },
        volumeByChannel: {
          ...(targetPattern.volumeByChannel ?? {}),
          [channelId]: DEFAULT_CHANNEL_VOLUME,
        },
      };

      emitClientMessage({ type: "CHANNEL_ADD", patternId: targetPatternId, channel });
      return {
        channels:
          targetPatternId === state.transport.activePatternId
            ? cloneChannelMap(nextPatternChannels)
            : state.channels,
        patterns: {
          ...state.patterns,
          [targetPatternId]: updatedPattern,
        },
      };
    }),

  removeChannel: (channelId, patternId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const targetPatternId = patternId ?? state.transport.activePatternId;
      const targetPattern = targetPatternId ? state.patterns[targetPatternId] : undefined;
      if (!targetPattern || !targetPatternId) return state;

      const currentPatternChannels = cloneChannelMap(
        resolvePatternChannels(targetPattern, state.channels),
      );
      const channelIds = Object.keys(currentPatternChannels);
      if (!currentPatternChannels[channelId] || channelIds.length <= MIN_CHANNELS) {
        return state;
      }

      const nextPatternChannels: Record<string, Channel> = {};
      Object.values(currentPatternChannels)
        .filter((ch) => ch.id !== channelId)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .forEach((ch, idx) => {
          nextPatternChannels[ch.id] = { ...ch, order: idx };
        });

      const nextSteps = { ...targetPattern.stepsByChannel };
      const nextNotes = { ...targetPattern.notesByChannel };
      const nextReverb = { ...targetPattern.reverbByChannel };
      const nextVolume = { ...(targetPattern.volumeByChannel ?? {}) };
      delete nextSteps[channelId];
      delete nextNotes[channelId];
      delete nextReverb[channelId];
      delete nextVolume[channelId];

      const updatedPattern: Pattern = {
        ...targetPattern,
        channels: nextPatternChannels,
        stepsByChannel: nextSteps,
        notesByChannel: nextNotes,
        reverbByChannel: nextReverb,
        volumeByChannel: nextVolume,
      };

      const isActivePattern = targetPatternId === state.transport.activePatternId;
      const nextSelectedPianoChannelId =
        isActivePattern && state.selectedPianoChannelId === channelId
          ? findFallbackPianoChannelId(nextPatternChannels, channelId)
          : state.selectedPianoChannelId;

      emitClientMessage({ type: "CHANNEL_REMOVE", patternId: targetPatternId, channelId });
      return {
        channels: isActivePattern ? cloneChannelMap(nextPatternChannels) : state.channels,
        patterns: {
          ...state.patterns,
          [targetPatternId]: updatedPattern,
        },
        selectedPianoChannelId: nextSelectedPianoChannelId,
      };
    }),

  reorderChannels: (channelIds, patternId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      if (channelIds.length === 0) return state;

      const targetPatternId = patternId ?? state.transport.activePatternId;
      const targetPattern = targetPatternId ? state.patterns[targetPatternId] : undefined;
      if (!targetPattern || !targetPatternId) return state;

      const currentPatternChannels = cloneChannelMap(
        resolvePatternChannels(targetPattern, state.channels),
      );
      const normalizedIds = normalizeChannelOrderIds(channelIds, currentPatternChannels);
      const nextPatternChannels: Record<string, Channel> = { ...currentPatternChannels };
      let changed = false;

      normalizedIds.forEach((id, idx) => {
        const existing = nextPatternChannels[id];
        if (existing && existing.order !== idx) {
          nextPatternChannels[id] = { ...existing, order: idx };
          changed = true;
        }
      });

      if (!changed) return state;

      const isActivePattern = targetPatternId === state.transport.activePatternId;
      emitClientMessage({
        type: "CHANNEL_REORDER",
        patternId: targetPatternId,
        channelIds: normalizedIds,
      });
      return {
        channels: isActivePattern ? cloneChannelMap(nextPatternChannels) : state.channels,
        patterns: {
          ...state.patterns,
          [targetPatternId]: {
            ...targetPattern,
            channels: nextPatternChannels,
          },
        },
      };
    }),

  setChannelVolume: (channelId, volume, patternId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const targetPatternId = patternId ?? state.transport.activePatternId;
      if (!targetPatternId) return state;
      const pattern = state.patterns[targetPatternId];
      if (!pattern || !Number.isFinite(volume)) return state;

      const patternChannels = resolvePatternChannels(pattern, state.channels);
      const channel = patternChannels[channelId];
      if (!channel) return state;

      const currentVolume = resolveChannelPatternVolume(
        pattern,
        channel,
        DEFAULT_CHANNEL_VOLUME,
      );
      const clampedVolume = clampFinite(volume, 0, 1, currentVolume);
      if (
        clampedVolume === currentVolume &&
        pattern.volumeByChannel?.[channelId] === clampedVolume
      ) {
        return state;
      }

      const nextPatternChannels: Record<string, Channel> = {
        ...cloneChannelMap(patternChannels),
        [channelId]: {
          ...channel,
          volume: clampedVolume,
        },
      };

      emitThrottledChannelVolume(targetPatternId, channelId, clampedVolume);
      return {
        channels:
          targetPatternId === state.transport.activePatternId
            ? cloneChannelMap(nextPatternChannels)
            : state.channels,
        patterns: {
          ...state.patterns,
          [targetPatternId]: {
            ...pattern,
            channels: nextPatternChannels,
            volumeByChannel: {
              ...(pattern.volumeByChannel ?? {}),
              [channelId]: clampedVolume,
            },
          },
        },
      };
    }),

  setChannelMixerTrack: (channelId, mixerTrack, patternId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const targetPatternId = patternId ?? state.transport.activePatternId;
      if (!targetPatternId) return state;
      const pattern = state.patterns[targetPatternId];
      if (!pattern) return state;

      const patternChannels = resolvePatternChannels(pattern, state.channels);
      const channel = patternChannels[channelId];
      if (!channel) return state;

      const safeTrack = clampMixerTrack(mixerTrack);
      if ((channel.mixerTrack ?? 0) === safeTrack) return state;

      const nextPatternChannels: Record<string, Channel> = {
        ...cloneChannelMap(patternChannels),
        [channelId]: {
          ...channel,
          mixerTrack: safeTrack,
        },
      };

      emitClientMessage({
        type: "CHANNEL_MIXER_ROUTE_UPDATE",
        patternId: targetPatternId,
        channelId,
        mixerTrack: safeTrack,
      });

      return {
        channels:
          targetPatternId === state.transport.activePatternId
            ? cloneChannelMap(nextPatternChannels)
            : state.channels,
        patterns: {
          ...state.patterns,
          [targetPatternId]: {
            ...pattern,
            channels: nextPatternChannels,
          },
        },
      };
    }),

  toggleMixerOpen: () => set((state) => ({ isMixerOpen: !state.isMixerOpen })),
  setMixerOpen: (isMixerOpen) => set({ isMixerOpen }),
  selectMixerInsert: (insertId) => set({ selectedMixerInsertId: clampMixerTrack(insertId) }),

  updateMixerInsert: (insertId, patch) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const safeId = clampMixerTrack(insertId);
      const existing = state.mixer.inserts[safeId];
      if (!existing) return state;

      const cleanPatch: Partial<Pick<MixerInsert, "name" | "volume" | "pan" | "muted" | "solo">> = {};
      if (typeof patch.name === "string") {
        const trimmed = patch.name.trim().slice(0, 24);
        if (trimmed.length > 0) cleanPatch.name = trimmed;
      }
      if (typeof patch.volume === "number" && Number.isFinite(patch.volume)) {
        cleanPatch.volume = Math.max(0, Math.min(1.25, patch.volume));
      }
      if (typeof patch.pan === "number" && Number.isFinite(patch.pan)) {
        cleanPatch.pan = Math.max(-1, Math.min(1, patch.pan));
      }
      if (typeof patch.muted === "boolean") {
        cleanPatch.muted = patch.muted;
      }
      if (typeof patch.solo === "boolean" && safeId !== 0) {
        cleanPatch.solo = patch.solo;
      }

      if (Object.keys(cleanPatch).length === 0) return state;

      emitClientMessage({
        type: "MIXER_INSERT_UPDATE",
        insertId: safeId,
        patch: cleanPatch,
      });

      return {
        mixer: {
          inserts: {
            ...state.mixer.inserts,
            [safeId]: {
              ...existing,
              ...cleanPatch,
            },
          },
        },
      };
    }),

  addMixerEffect: (insertId, type) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const safeId = clampMixerTrack(insertId);
      const existing = state.mixer.inserts[safeId];
      if (!existing || existing.effects.length >= MIXER_MAX_FX_SLOTS) return state;

      const nextSlot = createMixerEffectSlot(type, createEntityId("fx"));
      const nextEffects = [...existing.effects, nextSlot];

      emitClientMessage({
        type: "MIXER_FX_UPDATE",
        insertId: safeId,
        effects: nextEffects,
      });

      return {
        mixer: {
          inserts: {
            ...state.mixer.inserts,
            [safeId]: {
              ...existing,
              effects: nextEffects,
            },
          },
        },
      };
    }),

  removeMixerEffect: (insertId, effectId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const safeId = clampMixerTrack(insertId);
      const existing = state.mixer.inserts[safeId];
      if (!existing) return state;

      const nextEffects = existing.effects.filter((fx) => fx.id !== effectId);
      if (nextEffects.length === existing.effects.length) return state;

      emitClientMessage({
        type: "MIXER_FX_UPDATE",
        insertId: safeId,
        effects: nextEffects,
      });

      return {
        mixer: {
          inserts: {
            ...state.mixer.inserts,
            [safeId]: {
              ...existing,
              effects: nextEffects,
            },
          },
        },
      };
    }),

  toggleMixerEffect: (insertId, effectId) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const safeId = clampMixerTrack(insertId);
      const existing = state.mixer.inserts[safeId];
      if (!existing) return state;

      let changed = false;
      const nextEffects: MixerEffectSlot[] = existing.effects.map((fx) => {
        if (fx.id !== effectId) return fx;
        changed = true;
        return { ...fx, enabled: !fx.enabled } as MixerEffectSlot;
      });
      if (!changed) return state;

      emitClientMessage({
        type: "MIXER_FX_UPDATE",
        insertId: safeId,
        effects: nextEffects,
      });

      return {
        mixer: {
          inserts: {
            ...state.mixer.inserts,
            [safeId]: {
              ...existing,
              effects: nextEffects,
            },
          },
        },
      };
    }),

  updateMixerEffectParams: (insertId, effectId, paramsPatch) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const safeId = clampMixerTrack(insertId);
      const existing = state.mixer.inserts[safeId];
      if (!existing) return state;

      let changed = false;
      const nextEffects: MixerEffectSlot[] = existing.effects.map((fx) => {
        if (fx.id !== effectId) return fx;
        const normalized = normalizeMixerEffectSlot(
          {
            ...fx,
            params: { ...fx.params, ...paramsPatch },
          },
          fx.id,
        );
        if (!normalized) return fx;
        changed = true;
        return normalized;
      });
      if (!changed) return state;

      emitClientMessage({
        type: "MIXER_FX_UPDATE",
        insertId: safeId,
        effects: nextEffects,
      });

      return {
        mixer: {
          inserts: {
            ...state.mixer.inserts,
            [safeId]: {
              ...existing,
              effects: nextEffects,
            },
          },
        },
      };
    }),

  renamePattern: (patternId, name) =>
    set((state) => {
      if (isLocalUserSpectator(state)) return state;
      const pattern = state.patterns[patternId];
      if (!pattern) return state;

      const sanitized = sanitizeLabel(name, pattern.name);
      if (sanitized === pattern.name) return state;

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

      const sanitized = getSongDisplayTitle(sanitizeLabel(title, state.songTitle));
      if (sanitized === state.songTitle) return state;

      emitClientMessage({ type: "SONG_RENAME", title: sanitized });
      return { songTitle: sanitized };
    }),

  applyServerMessage: (message) =>
    set((state) => {
      if (
        message.type !== "ROOM_SNAPSHOT" &&
        "seq" in message &&
        message.seq <= state.lastAppliedSeq
      ) {
        return state;
      }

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
          const snapshot = normalizeRoomSnapshot(message.snapshot);
          const resolvedLocalUserId = message.localUserId ?? state.localUserId;
          const isSpectatorInRoom =
            snapshot.presence.find((u) => u.userId === resolvedLocalUserId)?.role === "SPECTATOR";

          const shouldPreserveLocalDraft =
            state.activeRoomId !== null &&
            snapshot.roomId === state.activeRoomId &&
            !isSpectatorInRoom &&
            !hasMusicalContent(snapshot) &&
            hasMusicalContent(state);

          if (shouldPreserveLocalDraft) {
            emitClientMessage({
              type: "ROOM_STATE_REPLACE",
              snapshot: {
                songTitle: state.songTitle,
                channels: state.channels,
                patterns: state.patterns,
                songClips: state.songClips,
                transport: {
                  ...state.transport,
                  isPlaying: false,
                  currentStep: 0,
                  songBar: 0,
                },
                shaderUniforms: state.shaderUniforms,
                mixer: state.mixer,
              },
            });

            return {
              activeRoomId: snapshot.roomId,
              presence: snapshot.presence,
              chatMessages: snapshot.chatMessages,
              hostUserId: snapshot.hostUserId ?? state.hostUserId,
              localUserId: resolvedLocalUserId,
              lastAppliedSeq: message.seq,
            };
          }

          const nextChannels =
            Object.keys(snapshot.channels).length > 0 ? snapshot.channels : state.channels;
          const nextPatterns =
            Object.keys(snapshot.patterns).length > 0 ? snapshot.patterns : state.patterns;
          const fallbackPatternId = Object.keys(nextPatterns)[0] ?? null;
          const validPianoChannel = nextChannels[state.selectedPianoChannelId]
            ? state.selectedPianoChannelId
            : findFallbackPianoChannelId(nextChannels);

          return {
            activeRoomId: snapshot.roomId,
            songTitle: getSongDisplayTitle(snapshot.songTitle ?? DEFAULT_SONG_TITLE),
            channels: nextChannels,
            patterns: nextPatterns,
            songClips: snapshot.songClips,
            transport: {
              ...snapshot.transport,
              activePatternId:
                snapshot.transport.activePatternId ??
                state.transport.activePatternId ??
                fallbackPatternId,
            },
            shaderUniforms: snapshot.shaderUniforms,
            mixer: normalizeMixerState(snapshot.mixer),
            presence: snapshot.presence,
            chatMessages: snapshot.chatMessages,
            hostUserId: snapshot.hostUserId ?? state.hostUserId,
            localUserId: resolvedLocalUserId,
            selectedPianoChannelId: validPianoChannel,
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

        case "PATTERN_UPSERT": {
          const incoming = message.pattern;
          const nextVolumeByChannel: Record<string, number> = {
            ...(incoming.volumeByChannel ?? {}),
          };
          const nextReverbByChannel: Record<string, number> = {
            ...(incoming.reverbByChannel ?? {}),
          };
          for (const [channelId, channel] of Object.entries(state.channels)) {
            if (typeof nextReverbByChannel[channelId] !== "number") {
              nextReverbByChannel[channelId] = 0;
            }
            nextVolumeByChannel[channelId] = resolveChannelPatternVolume(
              incoming,
              channel,
              DEFAULT_CHANNEL_VOLUME,
            );
          }
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [incoming.id]: {
                ...incoming,
                reverbByChannel: nextReverbByChannel,
                volumeByChannel: nextVolumeByChannel,
              },
            },
          };
        }

        case "PATTERN_LENGTH_UPDATE": {
          const pattern = state.patterns[message.patternId];
          if (!pattern || !Number.isFinite(message.lengthSteps)) {
            return { lastAppliedSeq: message.seq };
          }
          const nextLength =
            Math.max(1, Math.min(8, Math.round(message.lengthSteps / 16))) * 16;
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
              .map((n) => {
                const timing = normalizePianoNoteTiming(n.startStep, n.durationSteps, nextLength);
                return {
                  ...n,
                  startStep: timing.startStep,
                  durationSteps: timing.durationSteps,
                };
              });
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
          const timing = normalizePianoNoteTiming(
            message.note.startStep,
            message.note.durationSteps,
            pattern.lengthSteps,
          );
          const normalizedNote: PianoNote = {
            ...message.note,
            midi: clampPianoMidi(message.note.midi),
            startStep: timing.startStep,
            durationSteps: timing.durationSteps,
          };
          const existing = pattern.notesByChannel[message.channelId] ?? [];
          const hasNote = existing.some((n) => n.id === normalizedNote.id);
          return {
            lastAppliedSeq: message.seq,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                notesByChannel: {
                  ...pattern.notesByChannel,
                  [message.channelId]: hasNote
                    ? existing.map((n) => (n.id === normalizedNote.id ? normalizedNote : n))
                    : [...existing, normalizedNote],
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
              bassReactivity: clampFinite(
                message.patch.bassReactivity,
                0,
                2,
                prev.bassReactivity,
              ),
              midReactivity: clampFinite(
                message.patch.midReactivity,
                0,
                2,
                prev.midReactivity,
              ),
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
          const targetPatternId = message.patternId ?? state.transport.activePatternId;
          const targetPattern = targetPatternId ? state.patterns[targetPatternId] : undefined;
          if (!nextChannel?.id || !targetPattern || !targetPatternId) {
            return { lastAppliedSeq: message.seq };
          }
          const currentPatternChannels = cloneChannelMap(
            resolvePatternChannels(targetPattern, state.channels),
          );
          if (currentPatternChannels[nextChannel.id]) {
            return { lastAppliedSeq: message.seq };
          }
          const nextPatternChannels: Record<string, Channel> = {
            ...currentPatternChannels,
            [nextChannel.id]: nextChannel,
          };
          const updatedPattern: Pattern = {
            ...targetPattern,
            channels: nextPatternChannels,
            stepsByChannel: {
              ...targetPattern.stepsByChannel,
              [nextChannel.id]:
                targetPattern.stepsByChannel[nextChannel.id] ??
                createEmptySteps(targetPattern.lengthSteps),
            },
            notesByChannel: {
              ...targetPattern.notesByChannel,
              [nextChannel.id]: targetPattern.notesByChannel[nextChannel.id] ?? [],
            },
            reverbByChannel: {
              ...targetPattern.reverbByChannel,
              [nextChannel.id]: targetPattern.reverbByChannel[nextChannel.id] ?? 0,
            },
            volumeByChannel: {
              ...(targetPattern.volumeByChannel ?? {}),
              [nextChannel.id]:
                targetPattern.volumeByChannel?.[nextChannel.id] ?? DEFAULT_CHANNEL_VOLUME,
            },
          };
          return {
            lastAppliedSeq: message.seq,
            channels:
              targetPatternId === state.transport.activePatternId
                ? cloneChannelMap(nextPatternChannels)
                : state.channels,
            patterns: {
              ...state.patterns,
              [targetPatternId]: updatedPattern,
            },
          };
        }

        case "CHANNEL_REMOVE": {
          const targetPatternId = message.patternId ?? state.transport.activePatternId;
          const targetPattern = targetPatternId ? state.patterns[targetPatternId] : undefined;
          if (!targetPattern || !targetPatternId) {
            return { lastAppliedSeq: message.seq };
          }
          const currentPatternChannels = cloneChannelMap(
            resolvePatternChannels(targetPattern, state.channels),
          );
          if (!currentPatternChannels[message.channelId]) {
            return { lastAppliedSeq: message.seq };
          }
          const nextPatternChannels: Record<string, Channel> = {};
          Object.values(currentPatternChannels)
            .filter((ch) => ch.id !== message.channelId)
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .forEach((ch, idx) => {
              nextPatternChannels[ch.id] = { ...ch, order: idx };
            });

          const nextSteps = { ...targetPattern.stepsByChannel };
          const nextNotes = { ...targetPattern.notesByChannel };
          const nextReverb = { ...targetPattern.reverbByChannel };
          const nextVolume = { ...(targetPattern.volumeByChannel ?? {}) };
          delete nextSteps[message.channelId];
          delete nextNotes[message.channelId];
          delete nextReverb[message.channelId];
          delete nextVolume[message.channelId];

          const isActivePattern = targetPatternId === state.transport.activePatternId;
          return {
            lastAppliedSeq: message.seq,
            channels: isActivePattern ? cloneChannelMap(nextPatternChannels) : state.channels,
            patterns: {
              ...state.patterns,
              [targetPatternId]: {
                ...targetPattern,
                channels: nextPatternChannels,
                stepsByChannel: nextSteps,
                notesByChannel: nextNotes,
                reverbByChannel: nextReverb,
                volumeByChannel: nextVolume,
              },
            },
            selectedPianoChannelId:
              isActivePattern && state.selectedPianoChannelId === message.channelId
                ? findFallbackPianoChannelId(nextPatternChannels, message.channelId)
                : state.selectedPianoChannelId,
          };
        }

        case "CHANNEL_REORDER": {
          const targetPatternId = message.patternId ?? state.transport.activePatternId;
          const targetPattern = targetPatternId ? state.patterns[targetPatternId] : undefined;
          if (!targetPattern || !targetPatternId) {
            return { lastAppliedSeq: message.seq };
          }
          const currentPatternChannels = cloneChannelMap(
            resolvePatternChannels(targetPattern, state.channels),
          );
          const normalizedIds = normalizeChannelOrderIds(
            message.channelIds,
            currentPatternChannels,
          );
          const nextPatternChannels: Record<string, Channel> = { ...currentPatternChannels };
          normalizedIds.forEach((id, idx) => {
            const existing = nextPatternChannels[id];
            if (existing) {
              nextPatternChannels[id] = { ...existing, order: idx };
            }
          });
          const isActivePattern = targetPatternId === state.transport.activePatternId;
          return {
            lastAppliedSeq: message.seq,
            channels: isActivePattern ? cloneChannelMap(nextPatternChannels) : state.channels,
            patterns: {
              ...state.patterns,
              [targetPatternId]: {
                ...targetPattern,
                channels: nextPatternChannels,
              },
            },
          };
        }

        case "CHANNEL_VOLUME_UPDATE": {
          const pattern = state.patterns[message.patternId];
          if (!pattern || !Number.isFinite(message.volume)) {
            return { lastAppliedSeq: message.seq };
          }
          const patternChannels = resolvePatternChannels(pattern, state.channels);
          const channel = patternChannels[message.channelId];
          if (!channel) {
            return { lastAppliedSeq: message.seq };
          }
          const currentVolume = resolveChannelPatternVolume(
            pattern,
            channel,
            DEFAULT_CHANNEL_VOLUME,
          );
          const clampedVolume = clampFinite(message.volume, 0, 1, currentVolume);
          const nextPatternChannels: Record<string, Channel> = {
            ...cloneChannelMap(patternChannels),
            [message.channelId]: {
              ...channel,
              volume: clampedVolume,
            },
          };
          return {
            lastAppliedSeq: message.seq,
            channels:
              message.patternId === state.transport.activePatternId
                ? cloneChannelMap(nextPatternChannels)
                : state.channels,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                channels: nextPatternChannels,
                volumeByChannel: {
                  ...(pattern.volumeByChannel ?? {}),
                  [message.channelId]: clampedVolume,
                },
              },
            },
          };
        }

        case "CHANNEL_MIXER_ROUTE_UPDATE": {
          const pattern = state.patterns[message.patternId];
          if (!pattern) {
            return { lastAppliedSeq: message.seq };
          }
          const patternChannels = resolvePatternChannels(pattern, state.channels);
          const channel = patternChannels[message.channelId];
          if (!channel) {
            return { lastAppliedSeq: message.seq };
          }
          const safeTrack = clampMixerTrack(message.mixerTrack);
          const nextPatternChannels: Record<string, Channel> = {
            ...cloneChannelMap(patternChannels),
            [message.channelId]: {
              ...channel,
              mixerTrack: safeTrack,
            },
          };
          return {
            lastAppliedSeq: message.seq,
            channels:
              message.patternId === state.transport.activePatternId
                ? cloneChannelMap(nextPatternChannels)
                : state.channels,
            patterns: {
              ...state.patterns,
              [message.patternId]: {
                ...pattern,
                channels: nextPatternChannels,
              },
            },
          };
        }

        case "MIXER_INSERT_UPDATE": {
          const safeId = clampMixerTrack(message.insertId);
          const existing = state.mixer.inserts[safeId];
          if (!existing) {
            return { lastAppliedSeq: message.seq };
          }
          return {
            lastAppliedSeq: message.seq,
            mixer: {
              inserts: {
                ...state.mixer.inserts,
                [safeId]: {
                  ...existing,
                  ...message.patch,
                },
              },
            },
          };
        }

        case "MIXER_FX_UPDATE": {
          const safeId = clampMixerTrack(message.insertId);
          const existing = state.mixer.inserts[safeId];
          if (!existing || !Array.isArray(message.effects)) {
            return { lastAppliedSeq: message.seq };
          }
          const normalizedEffects: MixerEffectSlot[] = [];
          for (
            let i = 0;
            i < message.effects.length && normalizedEffects.length < MIXER_MAX_FX_SLOTS;
            i += 1
          ) {
            const slot = normalizeMixerEffectSlot(message.effects[i], `fx-${safeId}-${i + 1}`);
            if (slot) normalizedEffects.push(slot);
          }
          return {
            lastAppliedSeq: message.seq,
            mixer: {
              inserts: {
                ...state.mixer.inserts,
                [safeId]: {
                  ...existing,
                  effects: normalizedEffects,
                },
              },
            },
          };
        }

        case "PATTERN_RENAME": {
          const pattern = state.patterns[message.patternId];
          if (!pattern) {
            return { lastAppliedSeq: message.seq };
          }
          const sanitized = sanitizeLabel(message.name, pattern.name);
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
            songTitle: getSongDisplayTitle(sanitizeLabel(message.title, state.songTitle)),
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