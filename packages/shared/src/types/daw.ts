export type PlaybackMode = "pattern" | "song";

export type ChannelKind =
  | "kick"
  | "snare"
  | "hihat"
  | "percussion"
  | "synth"
  | "piano"
  | "guitar"
  | "bass"
  | "melodic";

export type InstrumentCategory = "percussion" | "melodic";

export type PercussionInstrumentId =
  | "open-hat"
  | "clap"
  | "rimshot"
  | "tom-low"
  | "tom-mid"
  | "tom-high"
  | "cowbell"
  | "shaker";

export type MelodicInstrumentId =
  | "electric-piano"
  | "clavinet"
  | "organ"
  | "clean-guitar"
  | "muted-guitar"
  | "poly-pad"
  | "synth-lead"
  | "arp-pluck";

export type BassInstrumentId =
  | "sub-bass"
  | "acid-bass"
  | "reese-bass"
  | "pluck-bass"
  | "fm-bass"
  | "analog-bass"
  | "dub-bass";

export type InstrumentId =
  | "kick"
  | "snare"
  | "hihat"
  | "synth"
  | "piano"
  | "guitar"
  | PercussionInstrumentId
  | MelodicInstrumentId
  | BassInstrumentId
  | (string & {});

export interface InstrumentPreset {
  id: InstrumentId;
  label: string;
  kind: ChannelKind;
  category: InstrumentCategory;
  defaultColor: string;
}

export type SynthWaveform = "sine" | "triangle" | "sawtooth" | "square";

export interface SynthParams {
  waveform: SynthWaveform;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  cutoff: number;
  resonance: number;
  detune: number;
  gain: number;
}

export interface Step {
  index: number;
  active: boolean;
  velocity: number;
  note?: number;
  pitchOffset?: number;
}

export interface Channel {
  id: string;
  /** Instrument catalog preset ID; defaults to `id` for backward compatibility. */
  instrumentId?: InstrumentId;
  name: string;
  kind: ChannelKind;
  color: string;
  /** Channel gain (0..1); defaults to 1 when normalizing legacy snapshots. */
  volume: number;
  pan: number;
  reverbSend: number; // 0..1
  muted: boolean;
  solo: boolean;
  order?: number;
  /** Mixer insert routing: 0 (or omitted) = Master, 1..12 = Insert 1–12. */
  mixerTrack?: number;
  synthParams?: SynthParams;
}

export interface PianoNote {
  id: string;
  midi: number; // 36 (C2) to 96 (C7)
  startStep: number;
  durationSteps: number;
  velocity: number; // 0..1
}

export type PianoNoteInput = Omit<PianoNote, "id"> & { id?: string };

export interface Pattern {
  id: string;
  name: string;
  color: string;
  lengthSteps: number;
  /** Per-pattern instrument/channel lineup; populated from legacy RoomSnapshot.channels on migration. */
  channels?: Record<string, Channel>;
  stepsByChannel: Record<string, Step[]>;
  notesByChannel: Record<string, PianoNote[]>;
  reverbByChannel: Record<string, number>;
  volumeByChannel?: Record<string, number>;
  lockedByUserId: string | null;
}

export type SongClipKind = "pattern" | "booth";

export interface SongClip {
  id: string;
  /** Clip kind; defaults to "pattern" for backward compatibility with legacy snapshots. */
  kind?: SongClipKind;
  /** Pattern ID when kind is "pattern" (or omitted). */
  patternId?: string;
  /** BoothClip ID when kind is "booth". */
  boothClipId?: string;
  trackIndex: number;
  startBar: number;
  lengthBars: number;
}

export interface TransportState {
  isPlaying: boolean;
  bpm: number;
  mode: PlaybackMode;
  playbackMode: PlaybackMode;
  currentStep: number;
  currentBar: number;
  songBar: number;
  activePatternId: string | null;
  loopEnabled: boolean;
}

export type BoothFilterType = "none" | "lowpass" | "bandpass" | "highpass";

export interface BoothClip {
  id: string;
  name: string;
  durationSec: number;
  startBar: number;
  startOffsetSec: number;
  trimStartSec: number;
  trimEndSec: number;
  /** Linear clip gain (0..1.5, default 1). */
  gain: number;
  /** Reverb send amount (0..1, default 0). */
  reverbSend: number;
  reversed: boolean;
  /** Playback speed / pitch shift multiplier (0.5..1.5, default 1). */
  playbackRate: number;
  filterType: BoothFilterType;
  /** Filter cutoff/center frequency in Hz (80..12000). */
  filterFrequency: number;
}
