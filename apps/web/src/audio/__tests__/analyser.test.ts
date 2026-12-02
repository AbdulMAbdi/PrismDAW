import { describe, expect, it } from "vitest";
import { AudioAnalyser, extractFrequencyBands } from "../analyser";

describe("extractFrequencyBands", () => {
  it("returns zeroed bands for empty or silent frequency bins", () => {
    expect(extractFrequencyBands(new Uint8Array(0))).toEqual({
      bass: 0,
      mid: 0,
      treble: 0,
    });

    const silence = new Uint8Array(128);
    expect(extractFrequencyBands(silence, 44100, 256)).toEqual({
      bass: 0,
      mid: 0,
      treble: 0,
    });
  });

  it("normalizes full-scale bins to 1.0 across bass, mid, and treble", () => {
    const fullScale = new Uint8Array(128).fill(255);
    const bands = extractFrequencyBands(fullScale, 44100, 256);

    expect(bands.bass).toBeCloseTo(1, 5);
    expect(bands.mid).toBeCloseTo(1, 5);
    expect(bands.treble).toBeCloseTo(1, 5);
  });

  it("isolates bass energy from mid and treble ranges", () => {
    // At 44100Hz / 256 FFT => ~172.27Hz per bin: bin 0..1 cover bass (20..250Hz)
    const bassHeavy = new Uint8Array(128);
    bassHeavy[0] = 255;
    bassHeavy[1] = 255;

    const bands = extractFrequencyBands(bassHeavy, 44100, 256);
    expect(bands.bass).toBeGreaterThan(0.9);
    expect(bands.treble).toBe(0);
  });

  it.todo("applies perceptual A-weighting across frequency bands");
  it.todo("applies exponential attack/release smoothing across consecutive frames");
});

describe("AudioAnalyser", () => {
  it("returns zeroed bands safely before an AnalyserNode is attached", () => {
    const analyser = new AudioAnalyser();
    expect(analyser.getBands()).toEqual({ bass: 0, mid: 0, treble: 0 });
    analyser.dispose();
  });

  it.todo("reads live Uint8Array frequency data from an attached AnalyserNode without reallocating");
});
