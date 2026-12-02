import type { AudioFrequencyBands } from "@prismdaw/shared";

export interface FrequencyBandRanges {
  bassHz: readonly [number, number];
  midHz: readonly [number, number];
  trebleHz: readonly [number, number];
}

export interface FrequencyBandGains {
  bass: number;
  mid: number;
  treble: number;
}

export interface AudioAnalyserOptions {
  fftSize?: number;
  minDecibels?: number;
  maxDecibels?: number;
  smoothingTimeConstant?: number;
  attackAlpha?: number;
  releaseAlpha?: number;
  ranges?: FrequencyBandRanges;
  gains?: FrequencyBandGains;
}

export const DEFAULT_BAND_RANGES: FrequencyBandRanges = {
  bassHz: [20, 250],
  midHz: [250, 2000],
  trebleHz: [2000, 12000],
};

// Gentle perceptual tilt so mid/treble transients match bass energy visually
export const DEFAULT_BAND_GAINS: FrequencyBandGains = {
  bass: 1.0,
  mid: 1.15,
  treble: 1.35,
};

const DEFAULT_ANALYSER_OPTIONS: Required<AudioAnalyserOptions> = {
  fftSize: 1024,
  minDecibels: -85,
  maxDecibels: -15,
  smoothingTimeConstant: 0.55,
  attackAlpha: 0.65,
  releaseAlpha: 0.15,
  ranges: DEFAULT_BAND_RANGES,
  gains: DEFAULT_BAND_GAINS,
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function averageRangeNormalized(bins: Uint8Array, startIndex: number, endIndex: number): number {
  if (bins.length === 0) return 0;

  const clampedStart = Math.max(0, Math.min(bins.length - 1, startIndex));
  const clampedEnd = Math.max(clampedStart, Math.min(bins.length - 1, endIndex));

  let sum = 0;
  let count = 0;
  for (let i = clampedStart; i <= clampedEnd; i++) {
    sum += bins[i] ?? 0;
    count += 1;
  }

  if (count === 0) return 0;
  return clamp01(sum / (count * 255));
}

/**
 * Pure helper converting Web Audio AnalyserNode frequency bins (0..255)
 * into normalized bass, mid, and treble energy levels in [0, 1].
 */
export function extractFrequencyBands(
  bins: Uint8Array,
  sampleRate = 44100,
  fftSize = bins.length * 2,
  ranges: FrequencyBandRanges = DEFAULT_BAND_RANGES,
  gains: FrequencyBandGains = DEFAULT_BAND_GAINS,
): AudioFrequencyBands {
  if (bins.length === 0 || sampleRate <= 0 || fftSize <= 0) {
    return { bass: 0, mid: 0, treble: 0 };
  }

  const hzPerBin = sampleRate / fftSize;
  const hzToBin = (hz: number) => Math.floor(hz / hzPerBin);

  const rawBass = averageRangeNormalized(bins, hzToBin(ranges.bassHz[0]), hzToBin(ranges.bassHz[1]));
  const rawMid = averageRangeNormalized(bins, hzToBin(ranges.midHz[0]), hzToBin(ranges.midHz[1]));
  const rawTreble = averageRangeNormalized(
    bins,
    hzToBin(ranges.trebleHz[0]),
    hzToBin(ranges.trebleHz[1]),
  );

  return {
    bass: clamp01(rawBass * gains.bass),
    mid: clamp01(rawMid * gains.mid),
    treble: clamp01(rawTreble * gains.treble),
  };
}

/**
 * Pure asymmetric exponential smoother: fast attack on rising transients,
 * slower release on falling tails.
 */
export function smoothFrequencyBands(
  current: AudioFrequencyBands,
  target: AudioFrequencyBands,
  attackAlpha = DEFAULT_ANALYSER_OPTIONS.attackAlpha,
  releaseAlpha = DEFAULT_ANALYSER_OPTIONS.releaseAlpha,
): AudioFrequencyBands {
  const smooth = (curr: number, next: number) => {
    const alpha = next > curr ? attackAlpha : releaseAlpha;
    return clamp01(curr + (next - curr) * alpha);
  };

  return {
    bass: smooth(current.bass, target.bass),
    mid: smooth(current.mid, target.mid),
    treble: smooth(current.treble, target.treble),
  };
}

export class AudioAnalyser {
  private analyserNode: AnalyserNode | null = null;
  private frequencyData: Uint8Array<ArrayBuffer> | null = null;
  private lastBands: AudioFrequencyBands = { bass: 0, mid: 0, treble: 0 };
  private options: Required<AudioAnalyserOptions>;

  constructor(options: AudioAnalyserOptions = {}) {
    this.options = {
      ...DEFAULT_ANALYSER_OPTIONS,
      ...options,
      ranges: options.ranges ?? DEFAULT_ANALYSER_OPTIONS.ranges,
      gains: options.gains ?? DEFAULT_ANALYSER_OPTIONS.gains,
    };
  }

  attachAnalyser(analyser: AnalyserNode | null): void {
    this.analyserNode = analyser;
    if (!analyser) {
      this.frequencyData = null;
      this.lastBands = { bass: 0, mid: 0, treble: 0 };
      return;
    }

    // Allocate once to keep 60fps requestAnimationFrame reads GC-free
    this.frequencyData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
  }

  connect(source: AudioNode | null, overrides?: AudioAnalyserOptions): void {
    if (!source) return;
    if (typeof source.context.createAnalyser !== "function") return;

    if (overrides) {
      this.options = {
        ...this.options,
        ...overrides,
        ranges: overrides.ranges ?? this.options.ranges,
        gains: overrides.gains ?? this.options.gains,
      };
    }

    const analyser = source.context.createAnalyser();
    analyser.fftSize = this.options.fftSize;
    analyser.minDecibels = this.options.minDecibels;
    analyser.maxDecibels = this.options.maxDecibels;
    analyser.smoothingTimeConstant = this.options.smoothingTimeConstant;

    source.connect(analyser);
    this.attachAnalyser(analyser);
  }

  getBands(): AudioFrequencyBands {
    if (!this.analyserNode || !this.frequencyData) {
      return this.lastBands;
    }

    this.analyserNode.getByteFrequencyData(this.frequencyData);
    const sampleRate = this.analyserNode.context.sampleRate;
    const nextBands = extractFrequencyBands(
      this.frequencyData,
      sampleRate,
      this.analyserNode.fftSize,
      this.options.ranges,
      this.options.gains,
    );

    this.lastBands = smoothFrequencyBands(
      this.lastBands,
      nextBands,
      this.options.attackAlpha,
      this.options.releaseAlpha,
    );
    return this.lastBands;
  }

  dispose(): void {
    this.analyserNode?.disconnect();
    this.analyserNode = null;
    this.frequencyData = null;
    this.lastBands = { bass: 0, mid: 0, treble: 0 };
  }
}