export type PlaybackMode = "pattern" | "song";

export type ChannelKind = "kick" | "snare" | "hihat" | "synth";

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
  muted: boolean;
  solo: boolean;
  synthParams?: SynthParams;
}

export interface Pattern {
  id: string;
  name: string;
  color: string;
  lengthSteps: number;
  stepsByChannel: Record<string, Step[]>;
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
  currentStep: number;
  currentBar: number;
  activePatternId: string | null;
  loopEnabled: boolean;
}
