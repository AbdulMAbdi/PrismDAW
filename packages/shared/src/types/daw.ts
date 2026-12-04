export type PlaybackMode = "pattern" | "song";

export type ChannelKind = "kick" | "snare" | "hihat" | "synth" | "piano" | "guitar";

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
  name: string;
  kind: ChannelKind;
  color: string;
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
