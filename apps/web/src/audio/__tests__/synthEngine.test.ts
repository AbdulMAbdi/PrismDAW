import { describe, expect, it, vi } from "vitest";
import { SynthEngine, midiToFrequency } from "../synthEngine";

function createMockAudioContext() {
  const createParam = () => ({
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });

  const createNode = () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
  });

  const ctx = {
    sampleRate: 44100,
    currentTime: 0,
    destination: {},
    createGain: vi.fn(() => ({
      ...createNode(),
      gain: createParam(),
    })),
    createDynamicsCompressor: vi.fn(() => ({
      ...createNode(),
      threshold: createParam(),
      knee: createParam(),
      ratio: createParam(),
      attack: createParam(),
      release: createParam(),
    })),
    createOscillator: vi.fn(() => ({
      ...createNode(),
      type: "sine",
      frequency: createParam(),
      detune: createParam(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createBiquadFilter: vi.fn(() => ({
      ...createNode(),
      type: "lowpass",
      frequency: createParam(),
      Q: createParam(),
    })),
    createBuffer: vi.fn((_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: vi.fn(() => ({
      ...createNode(),
      buffer: null as unknown,
      start: vi.fn(),
      stop: vi.fn(),
    })),
  };

  return ctx;
}

describe("midiToFrequency", () => {
  it("converts standard MIDI note numbers to equal-temperament Hz", () => {
    expect(midiToFrequency(69)).toBeCloseTo(440, 5); // A4
    expect(midiToFrequency(60)).toBeCloseTo(261.625565, 4); // C4
    expect(midiToFrequency(48)).toBeCloseTo(130.812783, 4); // C3
  });
});

describe("SynthEngine melodic voices", () => {
  it("schedules carrier and modulator oscillators for triggerPiano", () => {
    const mockCtx = createMockAudioContext();
    const engine = new SynthEngine(mockCtx as unknown as BaseAudioContext);

    engine.triggerPiano(0.1, 261.63, 0.5, 0.8);

    // Carrier + Modulator oscillators created and started
    expect(mockCtx.createOscillator).toHaveBeenCalledTimes(2);
    expect(mockCtx.createGain).toHaveBeenCalled();
  });

  it("synthesizes and caches Karplus-Strong buffers across repeated triggerGuitar calls", () => {
    const mockCtx = createMockAudioContext();
    const engine = new SynthEngine(mockCtx as unknown as BaseAudioContext);

    // SynthEngine constructor calls createBuffer once for its white-noise buffer
    const initialBufferCalls = mockCtx.createBuffer.mock.calls.length;

    // First pluck at 220 Hz generates a new Karplus-Strong buffer
    engine.triggerGuitar(0.1, 220, 0.6, 0.85);
    expect(mockCtx.createBuffer).toHaveBeenCalledTimes(initialBufferCalls + 1);

    // Second pluck at the same pitch hits the cache (no extra createBuffer call)
    engine.triggerGuitar(0.5, 220, 0.6, 0.85);
    expect(mockCtx.createBuffer).toHaveBeenCalledTimes(initialBufferCalls + 1);

    // Different pitch (330 Hz) generates a new cached buffer
    engine.triggerGuitar(0.9, 330, 0.6, 0.85);
    expect(mockCtx.createBuffer).toHaveBeenCalledTimes(initialBufferCalls + 2);
    expect(mockCtx.createBufferSource).toHaveBeenCalledTimes(3);
  });
});