export const MIXER_INSERT_COUNT = 12;
export const MIXER_MAX_FX_SLOTS = 4;

export type MixerPluginType =
  | "eq"
  | "limiter"
  | "delay"
  | "reverb"
  | "softclipper"
  | "prismbeat";

export type DelayDivision = "1/4" | "1/8" | "1/8D" | "1/16";

export type PrismBeatMode =
  | "halftime"
  | "reverse"
  | "stutter"
  | "pump"
  | "gate"
  | "tapestop";

export type PrismBeatLoopLength = "1/2" | "1" | "2";

export interface EqPluginParams {
  /** Low shelf gain at ~100 Hz (-12..+12 dB) */
  lowGainDb: number;
  /** Mid peaking center frequency (250..4000 Hz) */
  midFreqHz: number;
  /** Mid peaking gain (-12..+12 dB) */
  midGainDb: number;
  /** High shelf gain at ~8 kHz (-12..+12 dB) */
  highGainDb: number;
}

export interface LimiterPluginParams {
  /** Compressor/limiter threshold (-36..0 dB) */
  thresholdDb: number;
  /** Compression ratio (1..20) */
  ratio: number;
  /** Release time in seconds (0.02..1.0) */
  releaseSec: number;
  /** Makeup gain in dB (-6..+18 dB) */
  makeupGainDb: number;
}

export interface DelayPluginParams {
  /** BPM-synced delay time division */
  division: DelayDivision;
  /** Feedback amount (0..0.85) */
  feedback: number;
  /** Feedback lowpass tone filter frequency (400..12000 Hz) */
  toneHz: number;
  /** Dry/wet mix (0..1) */
  mix: number;
}

export interface ReverbPluginParams {
  /** Highpass low-cut frequency before reverb tail (60..1200 Hz) */
  lowCutHz: number;
  /** Dry/wet mix (0..1) */
  mix: number;
}

export interface SoftClipperPluginParams {
  /** Input drive multiplier (1..10) */
  drive: number;
  /** Saturation / soft-clip amount (0..1) */
  clipAmount: number;
  /** Output trim gain (0.25..1.5) */
  outputGain: number;
}

export interface PrismBeatParams {
  /** Time/volume gate preset mode */
  mode: PrismBeatMode;
  /** Dry/wet mix (0..1, default 1.0) */
  mix: number;
  /** Loop length in bars ('1/2' | '1' | '2', default '1') */
  loopLength: PrismBeatLoopLength;
  /** Anti-click envelope smoothing / crossfade (0..1, default 0.15) */
  smooth: number;
}

export type MixerPluginParamsByType = {
  eq: EqPluginParams;
  limiter: LimiterPluginParams;
  delay: DelayPluginParams;
  reverb: ReverbPluginParams;
  softclipper: SoftClipperPluginParams;
  prismbeat: PrismBeatParams;
};

export type MixerEffectSlot =
  | { id: string; type: "eq"; enabled: boolean; params: EqPluginParams }
  | { id: string; type: "limiter"; enabled: boolean; params: LimiterPluginParams }
  | { id: string; type: "delay"; enabled: boolean; params: DelayPluginParams }
  | { id: string; type: "reverb"; enabled: boolean; params: ReverbPluginParams }
  | { id: string; type: "softclipper"; enabled: boolean; params: SoftClipperPluginParams }
  | { id: string; type: "prismbeat"; enabled: boolean; params: PrismBeatParams };

export interface MixerInsert {
  /** 0 = Master, 1..12 = Inserts 1–12 */
  id: number;
  name: string;
  /** Linear fader gain (0..1.25, default 1.0) */
  volume: number;
  /** Stereo pan (-1..1, default 0) */
  pan: number;
  muted: boolean;
  solo: boolean;
  /** Up to 4 FX slots */
  effects: MixerEffectSlot[];
}

export interface MixerState {
  inserts: Record<number, MixerInsert>;
}

export interface MixerPluginCatalogItem {
  type: MixerPluginType;
  label: string;
  shortLabel: string;
  description: string;
}

export const MIXER_PLUGIN_CATALOG: readonly MixerPluginCatalogItem[] = [
  {
    type: "eq",
    label: "Prism EQ",
    shortLabel: "EQ",
    description: "3-band musical EQ (Low Shelf, Sweepable Mid, High Shelf)",
  },
  {
    type: "limiter",
    label: "Prism Limiter",
    shortLabel: "LIM",
    description: "Dynamics compressor & peak limiter with makeup gain",
  },
  {
    type: "delay",
    label: "Prism Delay",
    shortLabel: "DLY",
    description: "BPM-synced stereo echo with feedback & tone filter",
  },
  {
    type: "reverb",
    label: "Prism Reverb",
    shortLabel: "REV",
    description: "Lush procedural space with low-cut & dry/wet mix",
  },
  {
    type: "softclipper",
    label: "Soft Clipper",
    shortLabel: "CLIP",
    description: "Warm analog-style saturation & drive with output trim",
  },
  {
    type: "prismbeat",
    label: "PrismBeat",
    shortLabel: "BEAT",
    description: "BPM-synced time & volume gate processor (Half-Time, Reverse, Tape Stop, Pump)",
  },
] as const;
