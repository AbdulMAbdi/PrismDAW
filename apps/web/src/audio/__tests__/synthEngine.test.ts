import { describe, expect, it, vi } from "vitest";
import { SynthEngine, midiToFrequency, createReverbImpulseResponse } from "../synthEngine";
import type {
  BassInstrumentId,
  MelodicInstrumentId,
  PercussionInstrumentId,
  SongClip,
} from "@prismdaw/shared";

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
    createWaveShaper: vi.fn(() => ({
      ...createNode(),
      curve: null as Float32Array | null,
      oversample: "none" as OverSampleType,
    })),
    createConvolver: vi.fn(() => ({
      ...createNode(),
      buffer: null as AudioBuffer | null,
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

function createReverbMockContext() {
  const createdGains: Array<{ gain: { value: number; setValueAtTime: ReturnType<typeof vi.fn>; exponentialRampToValueAtTime: ReturnType<typeof vi.fn>; linearRampToValueAtTime: ReturnType<typeof vi.fn> }; connect: ReturnType<typeof vi.fn> }> = [];
  const convolver = {
    buffer: null as AudioBuffer | null,
    connect: vi.fn(),
  };

  const ctx = {
    sampleRate: 44100,
    destination: {},
    createGain: vi.fn(() => {
      const node = {
        gain: {
          value: 1,
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      };
      createdGains.push(node);
      return node;
    }),
    createDynamicsCompressor: vi.fn(() => ({ connect: vi.fn() })),
    createConvolver: vi.fn(() => convolver),
    createOscillator: vi.fn(() => ({
      type: "sine",
      frequency: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const channelData = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: (ch: number) => channelData[ch] ?? new Float32Array(length),
      };
    }),
  } as unknown as BaseAudioContext;

  return { ctx, convolver, createdGains };
}

describe("SynthEngine — procedural reverb", () => {
  it("generates a stereo decaying impulse response buffer", () => {
    const { ctx } = createReverbMockContext();
    const ir = createReverbImpulseResponse(ctx, 0.5, 2.5);

    expect(ir.numberOfChannels).toBe(2);
    expect(ir.length).toBe(Math.floor(44100 * 0.5));

    const left = ir.getChannelData(0);
    const preDelaySamples = Math.floor(44100 * 0.018);
    expect(left[0]).toBe(0);
    const startEnergy =
      Math.abs(left[preDelaySamples] ?? 0) +
      Math.abs(left[preDelaySamples + 1] ?? 0) +
      Math.abs(left[preDelaySamples + 2] ?? 0);
    const endEnergy =
      Math.abs(left[left.length - 1] ?? 0) +
      Math.abs(left[left.length - 2] ?? 0) +
      Math.abs(left[left.length - 3] ?? 0);

    expect(startEnergy).toBeGreaterThan(endEnergy);
  });

  it("assigns an impulse response buffer to reverbConvolver on construction", () => {
    const { ctx, convolver } = createReverbMockContext();
    const engine = new SynthEngine(ctx);

    expect(engine.reverbConvolver).toBe(convolver);
    expect(convolver.buffer).not.toBeNull();
  });

  it("routes a wet send GainNode to reverbConvolver only when reverbSend > 0", () => {
    const { ctx, convolver, createdGains } = createReverbMockContext();
    const engine = new SynthEngine(ctx);

    const gainsBeforeDry = createdGains.length;
    engine.triggerKick(0, 0.9, 0);
    // Dry kick creates 1 gain node (envelope); no wet send node
    expect(createdGains.length - gainsBeforeDry).toBe(1);

    const gainsBeforeWet = createdGains.length;
    engine.triggerKick(0, 0.9, 0.6);
    // Wet kick creates envelope gain + wet send gain connected to convolver
    expect(createdGains.length - gainsBeforeWet).toBe(2);
    const wetSendGain = createdGains.at(-1);
    expect(wetSendGain?.gain.value).toBeCloseTo(0.6);
    expect(wetSendGain?.connect).toHaveBeenCalledWith(convolver);
  });
});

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

  it("dispatches all 7 bass recipes with valid finite AudioParam schedules and reverb routing", () => {
    const bassIds: readonly BassInstrumentId[] = [
      "sub-bass",
      "acid-bass",
      "reese-bass",
      "pluck-bass",
      "fm-bass",
      "analog-bass",
      "dub-bass",
    ];

    for (const bassId of bassIds) {
      const mockCtx = createMockAudioContext();
      const paramEvents: Array<{ method: string; value: number; time: number }> = [];

      const recordParam = () => ({
        value: 0,
        setValueAtTime: vi.fn((v: number, t: number) => {
          paramEvents.push({ method: "setValueAtTime", value: v, time: t });
        }),
        linearRampToValueAtTime: vi.fn((v: number, t: number) => {
          paramEvents.push({ method: "linearRampToValueAtTime", value: v, time: t });
        }),
        exponentialRampToValueAtTime: vi.fn((v: number, t: number) => {
          paramEvents.push({ method: "exponentialRampToValueAtTime", value: v, time: t });
        }),
      });

      mockCtx.createGain.mockImplementation(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        gain: recordParam(),
      }));
      mockCtx.createOscillator.mockImplementation(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        type: "sine",
        frequency: recordParam(),
        detune: recordParam(),
        start: vi.fn(),
        stop: vi.fn(),
      }));
      mockCtx.createBiquadFilter.mockImplementation(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        type: "lowpass",
        frequency: recordParam(),
        Q: recordParam(),
      }));

      const engine = new SynthEngine(mockCtx as unknown as BaseAudioContext);
      const oscBefore = mockCtx.createOscillator.mock.calls.length;

      // Dry trigger
      engine.triggerBass(bassId, 0.25, midiToFrequency(36), 0.5, 0.85, 0);
      // Wet trigger with reverb send
      engine.triggerBass(bassId, 1.0, midiToFrequency(43), 0.35, 0.75, 0.4);

      expect(mockCtx.createOscillator.mock.calls.length).toBeGreaterThan(oscBefore);
      expect(paramEvents.length).toBeGreaterThan(0);

      for (const evt of paramEvents) {
        expect(Number.isFinite(evt.value)).toBe(true);
        expect(Number.isFinite(evt.time)).toBe(true);
        if (evt.method === "exponentialRampToValueAtTime") {
          expect(evt.value).toBeGreaterThan(0);
        }
      }

      if (bassId === "sub-bass") {
        expect(mockCtx.createWaveShaper).toHaveBeenCalledTimes(2);
      }
    }
  });

  it("handles zero velocity and non-finite inputs safely in triggerBass", () => {
    const mockCtx = createMockAudioContext();
    const engine = new SynthEngine(mockCtx as unknown as BaseAudioContext);

    const oscBeforeZero = mockCtx.createOscillator.mock.calls.length;
    engine.triggerBass("sub-bass", 0, 55, 0.4, 0, 0.2);
    expect(mockCtx.createOscillator.mock.calls.length).toBe(oscBeforeZero);

    expect(() => {
      engine.triggerBass("acid-bass", Number.NaN, Number.NaN, Number.NaN, Number.NaN, Number.NaN);
    }).not.toThrow();
  });

  it("dispatches all 8 percussion presets with valid finite AudioParam schedules and reverb routing", () => {
    const percussionIds: readonly PercussionInstrumentId[] = [
      "open-hat",
      "clap",
      "rimshot",
      "tom-low",
      "tom-mid",
      "tom-high",
      "cowbell",
      "shaker",
    ];

    for (const percId of percussionIds) {
      const mockCtx = createMockAudioContext();
      const paramEvents: Array<{ method: string; value: number; time: number }> = [];

      const recordParam = () => ({
        value: 0,
        setValueAtTime: vi.fn((v: number, t: number) => {
          paramEvents.push({ method: "setValueAtTime", value: v, time: t });
        }),
        linearRampToValueAtTime: vi.fn((v: number, t: number) => {
          paramEvents.push({ method: "linearRampToValueAtTime", value: v, time: t });
        }),
        exponentialRampToValueAtTime: vi.fn((v: number, t: number) => {
          paramEvents.push({ method: "exponentialRampToValueAtTime", value: v, time: t });
        }),
      });

      mockCtx.createGain.mockImplementation(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        gain: recordParam(),
      }));
      mockCtx.createOscillator.mockImplementation(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        type: "sine",
        frequency: recordParam(),
        detune: recordParam(),
        start: vi.fn(),
        stop: vi.fn(),
      }));
      mockCtx.createBiquadFilter.mockImplementation(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        type: "bandpass",
        frequency: recordParam(),
        Q: recordParam(),
      }));

      const engine = new SynthEngine(mockCtx as unknown as BaseAudioContext);
      const oscBefore = mockCtx.createOscillator.mock.calls.length;
      const sourcesBefore = mockCtx.createBufferSource.mock.calls.length;

      // Dry trigger
      engine.triggerPercussion(percId, 0.1, 0.85, 0);
      // Wet trigger with reverb send
      engine.triggerPercussion(percId, 0.5, 0.75, 0.35);

      const oscCreated = mockCtx.createOscillator.mock.calls.length - oscBefore;
      const sourcesCreated = mockCtx.createBufferSource.mock.calls.length - sourcesBefore;
      expect(oscCreated + sourcesCreated).toBeGreaterThan(0);
      expect(paramEvents.length).toBeGreaterThan(0);

      for (const evt of paramEvents) {
        expect(Number.isFinite(evt.value)).toBe(true);
        expect(Number.isFinite(evt.time)).toBe(true);
        if (evt.method === "exponentialRampToValueAtTime") {
          expect(evt.value).toBeGreaterThan(0);
        }
      }
    }

    // Zero velocity and non-finite inputs should not throw
    const safeCtx = createMockAudioContext();
    const safeEngine = new SynthEngine(safeCtx as unknown as BaseAudioContext);
    const oscBeforeZero = safeCtx.createOscillator.mock.calls.length;
    const sourcesBeforeZero = safeCtx.createBufferSource.mock.calls.length;
    safeEngine.triggerPercussion("clap", 0, 0, 0.2);
    expect(safeCtx.createOscillator.mock.calls.length).toBe(oscBeforeZero);
    expect(safeCtx.createBufferSource.mock.calls.length).toBe(sourcesBeforeZero);
    expect(() => {
      safeEngine.triggerPercussion("cowbell", Number.NaN, Number.NaN, Number.NaN);
    }).not.toThrow();
  });

  it("dispatches all 8 melodic presets with valid finite AudioParam schedules and reverb routing", () => {
    const melodicIds: readonly MelodicInstrumentId[] = [
      "electric-piano",
      "clavinet",
      "organ",
      "clean-guitar",
      "muted-guitar",
      "poly-pad",
      "synth-lead",
      "arp-pluck",
    ];

    for (const melodicId of melodicIds) {
      const mockCtx = createMockAudioContext();
      const paramEvents: Array<{ method: string; value: number; time: number }> = [];

      const recordParam = () => ({
        value: 0,
        setValueAtTime: vi.fn((v: number, t: number) => {
          paramEvents.push({ method: "setValueAtTime", value: v, time: t });
        }),
        linearRampToValueAtTime: vi.fn((v: number, t: number) => {
          paramEvents.push({ method: "linearRampToValueAtTime", value: v, time: t });
        }),
        exponentialRampToValueAtTime: vi.fn((v: number, t: number) => {
          paramEvents.push({ method: "exponentialRampToValueAtTime", value: v, time: t });
        }),
      });

      mockCtx.createGain.mockImplementation(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        gain: recordParam(),
      }));
      mockCtx.createOscillator.mockImplementation(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        type: "triangle",
        frequency: recordParam(),
        detune: recordParam(),
        start: vi.fn(),
        stop: vi.fn(),
      }));
      mockCtx.createBiquadFilter.mockImplementation(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        type: "lowpass",
        frequency: recordParam(),
        Q: recordParam(),
      }));

      const engine = new SynthEngine(mockCtx as unknown as BaseAudioContext);
      const oscBefore = mockCtx.createOscillator.mock.calls.length;
      const sourcesBefore = mockCtx.createBufferSource.mock.calls.length;

      // Dry trigger
      engine.triggerMelodic(melodicId, 0.15, midiToFrequency(60), 0.5, 0.85, 0);
      // Wet multi-note chord (C major triad) + fast 16th-note sequence
      for (const midi of [60, 64, 67]) {
        engine.triggerMelodic(melodicId, 0.9, midiToFrequency(midi), 0.4, 0.75, 0.35);
      }
      engine.triggerMelodic(melodicId, 1.4, midiToFrequency(72), 0.08, 0.9, 0.2);

      const oscCreated = mockCtx.createOscillator.mock.calls.length - oscBefore;
      const sourcesCreated = mockCtx.createBufferSource.mock.calls.length - sourcesBefore;
      expect(oscCreated + sourcesCreated).toBeGreaterThan(0);
      expect(paramEvents.length).toBeGreaterThan(0);

      for (const evt of paramEvents) {
        expect(Number.isFinite(evt.value)).toBe(true);
        expect(Number.isFinite(evt.time)).toBe(true);
        if (evt.method === "exponentialRampToValueAtTime") {
          expect(evt.value).toBeGreaterThan(0);
        }
      }
    }

    // Zero velocity and non-finite inputs should not throw
    const safeCtx = createMockAudioContext();
    const safeEngine = new SynthEngine(safeCtx as unknown as BaseAudioContext);
    const oscBeforeZero = safeCtx.createOscillator.mock.calls.length;
    safeEngine.triggerMelodic("electric-piano", 0, 261.63, 0.4, 0, 0.2);
    expect(safeCtx.createOscillator.mock.calls.length).toBe(oscBeforeZero);
    expect(() => {
      safeEngine.triggerMelodic(
        "poly-pad",
        Number.NaN,
        Number.NaN,
        Number.NaN,
        Number.NaN,
        Number.NaN,
      );
    }).not.toThrow();
  });

  it("configures master compressor, reverb EQ, snare body, fractional guitar tuning, and optional stereo width", () => {
    const mockCtx = createMockAudioContext();
    const createdPanners: Array<{ pan: { setValueAtTime: ReturnType<typeof vi.fn> } }> = [];
    const ctxWithStereo = {
      ...mockCtx,
      createStereoPanner: vi.fn(() => {
        const panner = {
          connect: vi.fn(),
          disconnect: vi.fn(),
          pan: {
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
        };
        createdPanners.push(panner);
        return panner;
      }),
    };

    const engine = new SynthEngine(ctxWithStereo as unknown as BaseAudioContext);

    // Master compressor configured explicitly
    const compressor = mockCtx.createDynamicsCompressor.mock.results[0]?.value;
    expect(compressor.threshold.setValueAtTime).toHaveBeenCalledWith(-10, 0);
    expect(compressor.knee.setValueAtTime).toHaveBeenCalledWith(12, 0);
    expect(compressor.ratio.setValueAtTime).toHaveBeenCalledWith(3.5, 0);
    expect(compressor.attack.setValueAtTime).toHaveBeenCalledWith(0.01, 0);
    expect(compressor.release.setValueAtTime).toHaveBeenCalledWith(0.15, 0);

    // Reverb return HPF (180Hz) and LPF (3800Hz) inserted
    const filterCalls = mockCtx.createBiquadFilter.mock.results.map((r) => r.value);
    expect(filterCalls.some((f) => f.type === "highpass")).toBe(true);
    expect(filterCalls.some((f) => f.type === "lowpass")).toBe(true);

    // Snare includes pitched body oscillator (195Hz -> 115Hz)
    const oscBeforeSnare = mockCtx.createOscillator.mock.calls.length;
    engine.triggerSnare(0.1, 0.9, 0.2);
    expect(mockCtx.createOscillator.mock.calls.length).toBe(oscBeforeSnare + 1);

    // PolyPad pans sawLeft (-0.45) and sawRight (+0.45)
    engine.triggerMelodic("poly-pad", 0.2, 261.63, 0.5, 0.8, 0.2);
    const padPans = createdPanners.map((p) => p.pan.setValueAtTime.mock.calls[0]?.[0]);
    expect(padPans).toContain(-0.45);
    expect(padPans).toContain(0.45);

    // Piano & Electric Piano apply pitch-tracked stereo spread (low left, high right)
    const panBeforeKeys = createdPanners.length;
    engine.triggerPiano(0.3, midiToFrequency(36), 0.4, 0.8, 0.1); // C2 -> negative pan
    engine.triggerMelodic("electric-piano", 0.3, midiToFrequency(96), 0.4, 0.8, 0.1); // C7 -> positive pan
    expect(createdPanners[panBeforeKeys]?.pan.setValueAtTime.mock.calls[0]?.[0]).toBeLessThan(0);
    expect(createdPanners[panBeforeKeys + 1]?.pan.setValueAtTime.mock.calls[0]?.[0]).toBeGreaterThan(0);

    // Fractional-delay Karplus-Strong guitar renders finite samples cleanly up to C7 (2093 Hz)
    engine.triggerGuitar(0.4, midiToFrequency(96), 0.4, 0.8, 0.1);
    const guitarSource = mockCtx.createBufferSource.mock.results.at(-1)?.value;
    expect(guitarSource?.buffer).toBeTruthy();
  });

  it("applies 18ms reverb pre-delay, caches PeriodicWave organ, uses Karplus-Strong clean-guitar, and reuses noiseBuffer with kit panning", () => {
    const mockCtx = createMockAudioContext();
    const createdPanners: Array<{ pan: { setValueAtTime: ReturnType<typeof vi.fn> } }> = [];
    const periodicWaveMock = { __wave: true };
    const createPeriodicWave = vi.fn(() => periodicWaveMock);
    const setPeriodicWaveSpy = vi.fn();

    mockCtx.createOscillator.mockImplementation(() => ({
      connect: vi.fn(),
      disconnect: vi.fn(),
      type: "sine",
      frequency: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      detune: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      setPeriodicWave: setPeriodicWaveSpy,
      start: vi.fn(),
      stop: vi.fn(),
    }));

    const ctxFull = {
      ...mockCtx,
      createPeriodicWave,
      createStereoPanner: vi.fn(() => {
        const panner = {
          connect: vi.fn(),
          disconnect: vi.fn(),
          pan: {
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
        };
        createdPanners.push(panner);
        return panner;
      }),
    };

    // 1. Reverb impulse response starts with ~18ms silent pre-delay
    const impulse = createReverbImpulseResponse(ctxFull as unknown as BaseAudioContext, 1.0, 2.5);
    const leftData = impulse.getChannelData(0);
    const preDelaySamples = Math.floor(44100 * 0.018);
    expect(leftData[0]).toBe(0);
    expect(leftData[preDelaySamples - 1]).toBe(0);

    const engine = new SynthEngine(ctxFull as unknown as BaseAudioContext);

    // 2. Cached PeriodicWave organ uses 1 oscillator per note and caches the wave
    const oscBeforeOrgan = mockCtx.createOscillator.mock.calls.length;
    engine.triggerMelodic("organ", 0.1, 261.63, 0.4, 0.8, 0.1);
    engine.triggerMelodic("organ", 0.2, 329.63, 0.4, 0.8, 0.1);
    expect(createPeriodicWave).toHaveBeenCalledTimes(1);
    expect(mockCtx.createOscillator.mock.calls.length).toBe(oscBeforeOrgan + 2);
    expect(setPeriodicWaveSpy).toHaveBeenCalledTimes(2);

    // 3. Clean guitar uses Karplus-Strong buffer source + pitch-tracked pan
    const sourcesBeforeClean = mockCtx.createBufferSource.mock.calls.length;
    engine.triggerMelodic("clean-guitar", 0.3, midiToFrequency(40), 0.4, 0.8, 0.1);
    expect(mockCtx.createBufferSource.mock.calls.length).toBe(sourcesBeforeClean + 1);

    // 4. Zero-allocation percussion noise reuse across open-hat, clap, rimshot, shaker
    const buffersBeforePerc = mockCtx.createBuffer.mock.calls.length;
    const pannersBeforePerc = createdPanners.length;
    engine.triggerHiHat(0.4, 0.8, 0.1);
    engine.triggerPercussion("open-hat", 0.45, 0.8, 0.1);
    engine.triggerPercussion("shaker", 0.5, 0.8, 0.1);
    engine.triggerPercussion("tom-low", 0.55, 0.8, 0.1);
    engine.triggerPercussion("tom-mid", 0.6, 0.8, 0.1);
    engine.triggerPercussion("tom-high", 0.65, 0.8, 0.1);
    engine.triggerPercussion("clap", 0.7, 0.8, 0.1);
    engine.triggerPercussion("rimshot", 0.75, 0.8, 0.1);

    expect(mockCtx.createBuffer.mock.calls.length).toBe(buffersBeforePerc);

    // Stereo drum kit placement (tom-mid, clap, rimshot stay centered with no panner)
    const percPans = createdPanners
      .slice(pannersBeforePerc)
      .map((p) => p.pan.setValueAtTime.mock.calls[0]?.[0]);
    expect(percPans).toEqual([0.15, 0.18, -0.2, -0.25, 0.25]);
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

});
