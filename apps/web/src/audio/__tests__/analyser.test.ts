import { describe, expect, it, vi } from "vitest";
import {
  AudioAnalyser,
  DEFAULT_BAND_GAINS,
  DEFAULT_BAND_RANGES,
  extractFrequencyBands,
  smoothFrequencyBands,
} from "@/audio/analyser";

describe("extractFrequencyBands", () => {
  it("returns zeros for empty buffers or invalid sampleRate/fftSize", () => {
    expect(extractFrequencyBands(new Uint8Array(0))).toEqual({
      bass: 0,
      mid: 0,
      treble: 0,
    });

    const filled = new Uint8Array(512).fill(255);
    expect(extractFrequencyBands(filled, 0, 1024)).toEqual({
      bass: 0,
      mid: 0,
      treble: 0,
    });
    expect(extractFrequencyBands(filled, 44100, 0)).toEqual({
      bass: 0,
      mid: 0,
      treble: 0,
    });
  });

  it("isolates bass, mid, and treble energy into their respective bands", () => {
    const sampleRate = 44100;
    const fftSize = 1024; // ~43.07 Hz per bin
    const hzPerBin = sampleRate / fftSize;

    // Bass-only signal (~100 Hz)
    const bassBins = new Uint8Array(fftSize / 2);
    const bassStart = Math.floor(DEFAULT_BAND_RANGES.bassHz[0] / hzPerBin);
    const bassEnd = Math.floor(DEFAULT_BAND_RANGES.bassHz[1] / hzPerBin);
    for (let i = bassStart; i <= bassEnd; i++) {
      bassBins[i] = 255;
    }

    const bassResult = extractFrequencyBands(bassBins, sampleRate, fftSize);
    expect(bassResult.bass).toBe(1);
    expect(bassResult.mid).toBeLessThan(0.2);
    expect(bassResult.treble).toBe(0);

    // Treble-only signal (2000..12000 Hz)
    const trebleBins = new Uint8Array(fftSize / 2);
    const trebleStart = Math.floor(DEFAULT_BAND_RANGES.trebleHz[0] / hzPerBin);
    const trebleEnd = Math.floor(DEFAULT_BAND_RANGES.trebleHz[1] / hzPerBin);
    for (let i = trebleStart; i <= trebleEnd; i++) {
      trebleBins[i] = 128; // ~0.5 normalized before perceptual gain
    }

    const trebleResult = extractFrequencyBands(trebleBins, sampleRate, fftSize);
    expect(trebleResult.bass).toBe(0);
    expect(trebleResult.treble).toBeGreaterThan(0.5);
    expect(trebleResult.treble).toBeLessThanOrEqual(1);
  });

  it("clamps perceptual gain-boosted values to [0, 1]", () => {
    const maxedBins = new Uint8Array(512).fill(255);
    const result = extractFrequencyBands(
      maxedBins,
      44100,
      1024,
      DEFAULT_BAND_RANGES,
      DEFAULT_BAND_GAINS,
    );

    expect(result.bass).toBe(1);
    expect(result.mid).toBe(1);
    expect(result.treble).toBe(1);
  });
});

describe("smoothFrequencyBands", () => {
  it("applies faster attack on rising transients than release on falling tails", () => {
    const attack = smoothFrequencyBands(
      { bass: 0, mid: 0, treble: 0 },
      { bass: 1, mid: 1, treble: 1 },
      0.65,
      0.15,
    );
    expect(attack.bass).toBeCloseTo(0.65, 5);

    const release = smoothFrequencyBands(
      { bass: 1, mid: 1, treble: 1 },
      { bass: 0, mid: 0, treble: 0 },
      0.65,
      0.15,
    );
    expect(release.bass).toBeCloseTo(0.85, 5);
    expect(attack.bass).toBeGreaterThan(1 - release.bass);
  });
});

describe("AudioAnalyser", () => {
  it("returns silent bands before attach and reads/cleans up with a mock AnalyserNode", () => {
    const analyser = new AudioAnalyser();
    expect(analyser.getBands()).toEqual({ bass: 0, mid: 0, treble: 0 });

    const disconnect = vi.fn();
    const getByteFrequencyData = vi.fn((target: Uint8Array) => {
      target.fill(255);
    });

    const mockNode = {
      frequencyBinCount: 512,
      fftSize: 1024,
      context: { sampleRate: 44100 },
      getByteFrequencyData,
      disconnect,
    } as unknown as AnalyserNode;

    analyser.attachAnalyser(mockNode);
    const bands = analyser.getBands();

    expect(getByteFrequencyData).toHaveBeenCalledTimes(1);
    expect(bands.bass).toBeGreaterThan(0);
    expect(bands.mid).toBeGreaterThan(0);
    expect(bands.treble).toBeGreaterThan(0);

    analyser.dispose();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(analyser.getBands()).toEqual({ bass: 0, mid: 0, treble: 0 });
  });
});