import { describe, expect, it, vi } from "vitest";
import { SynthEngine, midiToFrequency } from "../synthEngine";
import type { SongClip } from "@prismdaw/shared";

function resolveSongStep(clips: SongClip[], songStepCounter: number, loopEnabled: boolean) {
  const currentBar = Math.floor(songStepCounter / 16);
  const localStep = songStepCounter % 16;
  const songLengthBars =
    clips.length > 0
      ? Math.max(...clips.map((clip) => clip.startBar + clip.lengthBars))
      : 1;

  const reachedEnd = !loopEnabled && currentBar >= songLengthBars;
  const effectiveBar = loopEnabled ? currentBar % songLengthBars : currentBar;
  const activeClips = reachedEnd
    ? []
    : clips.filter(
      (clip) =>
        effectiveBar >= clip.startBar &&
        effectiveBar < clip.startBar + clip.lengthBars,
    );

  return {
    currentBar,
    localStep,
    songLengthBars,
    effectiveBar,
    reachedEnd,
    activeClips,
  };
}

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

describe("Song mode clip resolution", () => {
  const clips: SongClip[] = [
    { id: "c1", patternId: "pat-1", trackIndex: 0, startBar: 0, lengthBars: 2 },
    { id: "c2", patternId: "pat-2", trackIndex: 1, startBar: 1, lengthBars: 2 },
  ];

  it("finds overlapping clips across tracks and loops after the last clip bar", () => {
    // Bar 1 (step 16): both c1 (bars 0..1) and c2 (bars 1..2) are active
    const bar1 = resolveSongStep(clips, 16, true);
    expect(bar1.effectiveBar).toBe(1);
    expect(bar1.localStep).toBe(0);
    expect(bar1.activeClips.map((c) => c.id)).toEqual(["c1", "c2"]);

    // Song ends at bar 3 (max startBar + lengthBars = 3), so step 48 (bar 3) wraps to bar 0
    const wrapped = resolveSongStep(clips, 48, true);
    expect(wrapped.songLengthBars).toBe(3);
    expect(wrapped.effectiveBar).toBe(0);
    expect(wrapped.activeClips.map((c) => c.id)).toEqual(["c1"]);
  });

  it("reports reachedEnd when loopEnabled is false past the final clip bar", () => {
    const endResult = resolveSongStep(clips, 48, false);
    expect(endResult.reachedEnd).toBe(true);
    expect(endResult.activeClips).toEqual([]);
  });

  it.todo("resolves multi-bar pattern step offsets via (songStepCounter - clip.startBar * 16) % pattern.lengthSteps");
});

describe("SynthEngine procedural reverb bus (Day 5)", () => {
  it.todo("generates a stereo decaying white-noise impulse response in createReverbImpulseResponse");
  it.todo("routes per-trigger wet reverb send into reverbConvolver when channel.reverbSend > 0");
});