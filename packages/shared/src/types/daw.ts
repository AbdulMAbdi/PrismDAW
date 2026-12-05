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
  synthParams?: SynthParams;
}

export interface PianoNote {
  id: string;
  midi: number; // 48 (C3) to 71 (B4)
  startStep: number; // 0..15
  durationSteps: number; // 1..16
  velocity: number; // 0..1
}

export type PianoNoteInput = Omit<PianoNote, "id"> & { id?: string };

export interface Pattern {
  id: string;
  name: string;
  color: string;
  lengthSteps: number;
  stepsByChannel: Record<string, Step[]>;
  notesByChannel: Record<string, PianoNote[]>;
  reverbByChannel: Record<string, number>;
  volumeByChannel?: Record<string, number>;
  lockedByUserId: string | null;
}

export interface SongClip {
  id: string;
  patternId: string;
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
