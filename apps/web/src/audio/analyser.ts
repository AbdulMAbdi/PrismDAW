import type { AudioFrequencyBands } from "@prismdaw/shared";

export interface FrequencyBandRanges {
  bassHz: readonly [number, number];
  midHz: readonly [number, number];
  trebleHz: readonly [number, number];
}

export const DEFAULT_BAND_RANGES: FrequencyBandRanges = {
  bassHz: [20, 250],
  midHz: [250, 2000],
  trebleHz: [2000, 12000],
};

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
  return Math.max(0, Math.min(1, sum / (count * 255)));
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
): AudioFrequencyBands {
  if (bins.length === 0 || sampleRate <= 0 || fftSize <= 0) {
    return { bass: 0, mid: 0, treble: 0 };
  }

  const hzPerBin = sampleRate / fftSize;
  const hzToBin = (hz: number) => Math.floor(hz / hzPerBin);

  // TODO(audio): tune frequency band cutoffs, perceptual A-weighting, and dynamic gain normalization
  const bass = averageRangeNormalized(bins, hzToBin(ranges.bassHz[0]), hzToBin(ranges.bassHz[1]));
  const mid = averageRangeNormalized(bins, hzToBin(ranges.midHz[0]), hzToBin(ranges.midHz[1]));
  const treble = averageRangeNormalized(
    bins,
    hzToBin(ranges.trebleHz[0]),
    hzToBin(ranges.trebleHz[1]),
  );

  return { bass, mid, treble };
}

export class AudioAnalyser {
  private analyserNode: AnalyserNode | null = null;
  private frequencyData: Uint8Array<ArrayBuffer> | null = null;
  private lastBands: AudioFrequencyBands = { bass: 0, mid: 0, treble: 0 };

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

  connect(source: AudioNode | null): void {
    if (!source) return;
    if (typeof source.context.createAnalyser !== "function") return;

    const analyser = source.context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.8;
    // TODO(audio): expose configurable fftSize, minDecibels, maxDecibels, and smoothingTimeConstant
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
    );

    // TODO(audio): apply exponential attack/release smoothing across animation frames
    this.lastBands = nextBands;
    return this.lastBands;
  }

  dispose(): void {
    this.analyserNode?.disconnect();
    this.analyserNode = null;
    this.frequencyData = null;
    this.lastBands = { bass: 0, mid: 0, treble: 0 };
  }
}
