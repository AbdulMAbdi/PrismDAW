import { describe, expect, it, vi } from "vitest";
import {
  createDefaultRoomSnapshot,
  getInstrumentPreset,
  INSTRUMENT_CATALOG,
  isSampledInstrumentId,
  normalizeRoomSnapshot,
  sharedPreviewToRoomSnapshot,
} from "@prismdaw/shared";
import {
  getInstrumentPickerCategory,
  groupInstrumentCatalog,
  INSTRUMENT_PICKER_CATEGORIES,
  previewInstrumentPreset,
} from "@/lib/instrumentPicker";
import {
  SAMPLED_INSTRUMENT_CONFIGS,
  SampledInstrumentEngine,
  type SampledInstrumentFactories,
  type SmplrInstanceLike,
} from "../sampledInstrumentEngine";
import { SynthEngine } from "../synthEngine";

function createMockAudioParam(initial = 0): AudioParam {
  return {
    value: initial,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  } as unknown as AudioParam;
}

function createMockAudioNode(): AudioNode {
  return {
    connect: vi.fn(),
    disconnect: vi.fn(),
  } as unknown as AudioNode;
}

function createMockAudioContext(): BaseAudioContext {
  const createGain = () => ({
    ...createMockAudioNode(),
    gain: createMockAudioParam(1),
  });

  const createOscillator = () => ({
    ...createMockAudioNode(),
    type: "sine" as OscillatorType,
    frequency: createMockAudioParam(440),
    detune: createMockAudioParam(0),
    setPeriodicWave: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  });

  const createBiquadFilter = () => ({
    ...createMockAudioNode(),
    type: "lowpass" as BiquadFilterType,
    frequency: createMockAudioParam(1000),
    Q: createMockAudioParam(1),
    gain: createMockAudioParam(0),
  });

  const createBufferSource = () => ({
    ...createMockAudioNode(),
    buffer: null as AudioBuffer | null,
    loop: false,
    playbackRate: createMockAudioParam(1),
    start: vi.fn(),
    stop: vi.fn(),
  });

  const createDynamicsCompressor = () => ({
    ...createMockAudioNode(),
    threshold: createMockAudioParam(-10),
    knee: createMockAudioParam(12),
    ratio: createMockAudioParam(3.5),
    attack: createMockAudioParam(0.01),
    release: createMockAudioParam(0.15),
  });

  const createStereoPanner = () => ({
    ...createMockAudioNode(),
    pan: createMockAudioParam(0),
  });

  const createWaveShaper = () => ({
    ...createMockAudioNode(),
    curve: null as Float32Array | null,
    oversample: "none" as OverSampleType,
  });

  const createBuffer = (channels: number, length: number, sampleRate: number): AudioBuffer => {
    const channelData = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (ch: number) => channelData[ch] ?? new Float32Array(length),
    } as unknown as AudioBuffer;
  };

  return {
    sampleRate: 48000,
    currentTime: 0,
    destination: createMockAudioNode(),
    createGain: vi.fn(createGain),
    createOscillator: vi.fn(createOscillator),
    createBiquadFilter: vi.fn(createBiquadFilter),
    createBufferSource: vi.fn(createBufferSource),
    createDynamicsCompressor: vi.fn(createDynamicsCompressor),
    createStereoPanner: vi.fn(createStereoPanner),
    createWaveShaper: vi.fn(createWaveShaper),
    createBuffer: vi.fn(createBuffer),
    createConvolver: vi.fn(() => ({ ...createMockAudioNode(), buffer: null })),
    createAnalyser: vi.fn(() => ({
      ...createMockAudioNode(),
      fftSize: 2048,
      frequencyBinCount: 1024,
      smoothingTimeConstant: 0.8,
      getByteFrequencyData: vi.fn(),
      getFloatTimeDomainData: vi.fn(),
    })),
  } as unknown as BaseAudioContext;
}

describe("Phase B: Expanded Instrument Catalog & Picker Mapping", () => {
  it("maps every catalog instrument (procedural + sampled) to a valid picker category", () => {
    const validCategoryIds = new Set(INSTRUMENT_PICKER_CATEGORIES.map((c) => c.id));
    expect(validCategoryIds.has("orchestral")).toBe(true);

    const grouped = groupInstrumentCatalog(INSTRUMENT_CATALOG);
    let totalGrouped = 0;

    for (const preset of INSTRUMENT_CATALOG) {
      const cat = getInstrumentPickerCategory(preset);
      expect(validCategoryIds.has(cat)).toBe(true);
    }

    for (const catId of validCategoryIds) {
      expect(grouped[catId].length).toBeGreaterThan(0);
      totalGrouped += grouped[catId].length;
    }

    expect(totalGrouped).toBe(INSTRUMENT_CATALOG.length);
  });

  it("registers descriptors for every sampled catalog instrument", () => {
    const sampledPresets = INSTRUMENT_CATALOG.filter((p) => p.engine === "sampled");
    expect(sampledPresets.length).toBe(14);

    for (const preset of sampledPresets) {
      expect(isSampledInstrumentId(preset.id)).toBe(true);
      expect(
        SAMPLED_INSTRUMENT_CONFIGS[preset.id as keyof typeof SAMPLED_INSTRUMENT_CONFIGS],
      ).toBeDefined();
    }

    // All original procedural instruments remain non-sampled
    expect(isSampledInstrumentId("kick")).toBe(false);
    expect(isSampledInstrumentId("piano")).toBe(false);
    expect(isSampledInstrumentId("glide-808")).toBe(false);
    expect(getInstrumentPreset("sampled-grand-piano")?.engine).toBe("sampled");
  });

  it("preserves backwards compatibility for legacy room and share snapshots with original instruments", () => {
    const legacySnapshot = createDefaultRoomSnapshot("legacy-room");
    delete legacySnapshot.mixer;
    const normalizedRoom = normalizeRoomSnapshot(legacySnapshot);

    expect(Object.keys(normalizedRoom.channels)).toEqual(
      expect.arrayContaining(["kick", "snare", "hihat", "synth", "piano", "guitar", "sub-bass"]),
    );

    const hydratedRoom = sharedPreviewToRoomSnapshot({
      id: "abc12345",
      createdAt: "2026-01-01T00:00:00.000Z",
      studioName: "Legacy Track",
      creatorName: "Producer-1",
      theme: "obsidian",
      bpm: 120,
      patterns: normalizedRoom.patterns,
      songGrid: [],
      totalBars: 1,
      shaderUniforms: normalizedRoom.shaderUniforms,
    });

    expect(hydratedRoom.transport.bpm).toBe(120);
    expect(Object.keys(hydratedRoom.patterns)).toContain("pat-1");
  });
});

describe("Phase B: 12 New Zero-Latency Procedural SynthEngine Voices", () => {
  it("triggers all 4 new procedural percussion voices cleanly", () => {
    const ctx = createMockAudioContext();
    const synth = new SynthEngine(ctx);

    for (const id of ["crash-cymbal", "finger-snap", "conga-808", "woodblock"] as const) {
      expect(() => synth.triggerPercussion(id, 0.1, 0.85, 0.2)).not.toThrow();
    }
  });

  it("triggers all 6 new procedural melodic voices cleanly", () => {
    const ctx = createMockAudioContext();
    const synth = new SynthEngine(ctx);

    for (const id of [
      "fm-marimba",
      "lofi-keys",
      "supersaw-lead",
      "synth-brass",
      "fm-bell-pluck",
      "choir-pad",
    ] as const) {
      expect(() => synth.triggerMelodic(id, 0.1, 261.63, 0.4, 0.85, 0.25)).not.toThrow();
    }
  });

  it("triggers both new procedural bass voices cleanly", () => {
    const ctx = createMockAudioContext();
    const synth = new SynthEngine(ctx);

    for (const id of ["glide-808", "fm-slap-bass"] as const) {
      expect(() => synth.triggerBass(id, 0.1, 65.41, 0.45, 0.9, 0.1)).not.toThrow();
    }
  });
});

describe("Phase B: SampledInstrumentEngine caching, mixer routing, and disposal", () => {
  function createMockFactories(shouldFail = false) {
    const created: Array<{
      kind: "piano" | "soundfont" | "drum";
      instrument?: string;
      destination: AudioNode;
      instance: SmplrInstanceLike & {
        start: ReturnType<typeof vi.fn>;
        stop: ReturnType<typeof vi.fn>;
        dispose: ReturnType<typeof vi.fn>;
      };
    }> = [];

    const makeInstance = () => ({
      ready: shouldFail ? Promise.reject(new Error("Network error")) : Promise.resolve(),
      start: vi.fn(),
      stop: vi.fn(),
      dispose: vi.fn(),
    });

    const factories: SampledInstrumentFactories = {
      createPiano: vi.fn((_ctx, options) => {
        const instance = makeInstance();
        created.push({ kind: "piano", destination: options.destination, instance });
        return instance;
      }),
      createSoundfont: vi.fn((_ctx, options) => {
        const instance = makeInstance();
        created.push({
          kind: "soundfont",
          instrument: options.instrument,
          destination: options.destination,
          instance,
        });
        return instance;
      }),
      createDrumMachine: vi.fn((_ctx, options) => {
        const instance = makeInstance();
        created.push({
          kind: "drum",
          instrument: options.instrument,
          destination: options.destination,
          instance,
        });
        return instance;
      }),
      createStorage: () => undefined,
    };

    return { factories, created };
  }

  it("caches instances per (instrumentId, destinationNode) and isolates mixer insert destinations", async () => {
    const ctx = createMockAudioContext();
    const { factories, created } = createMockFactories();
    const engine = new SampledInstrumentEngine(ctx, { factories });

    const masterDest = createMockAudioNode();
    const insert2Dest = createMockAudioNode();

    const loaded1 = await engine.preload("sampled-grand-piano", masterDest);
    const loaded2 = await engine.preload("sampled-grand-piano", masterDest);
    expect(loaded1).toBe(true);
    expect(loaded2).toBe(true);
    expect(created).toHaveLength(1);
    expect(engine.getStatus("sampled-grand-piano")).toBe("ready");

    // Routing the same instrument to Insert 2 creates a separate routed instance
    const loadedInsert2 = await engine.preload("sampled-grand-piano", insert2Dest);
    expect(loadedInsert2).toBe(true);
    expect(created).toHaveLength(2);

    const played = engine.triggerNote("sampled-grand-piano", insert2Dest, 0.25, 60, 0.5, 0.8, 0.2);
    expect(played).toBe(true);
    expect(created[1]!.instance.start).toHaveBeenCalledWith(
      expect.objectContaining({ note: 60, time: 0.25, duration: 0.5 }),
    );
    expect(created[0]!.instance.start).not.toHaveBeenCalled();
  });

  it("handles fetch failures gracefully without crashing playback", async () => {
    const ctx = createMockAudioContext();
    const { factories } = createMockFactories(true);
    const engine = new SampledInstrumentEngine(ctx, { factories });
    const dest = createMockAudioNode();

    const loaded = await engine.preload("sampled-warm-strings", dest);
    expect(loaded).toBe(false);
    expect(engine.getStatus("sampled-warm-strings")).toBe("error");
    expect(engine.triggerNote("sampled-warm-strings", dest, 0.1, 60, 0.4, 0.8, 0)).toBe(false);
  });

  it("disposes unused instances on pruneUnused and disposeAll", async () => {
    const ctx = createMockAudioContext();
    const { factories, created } = createMockFactories();
    const engine = new SampledInstrumentEngine(ctx, { factories });

    const destA = createMockAudioNode();
    const destB = createMockAudioNode();

    await engine.preload("sampled-rhodes-ep", destA);
    await engine.preload("sampled-kick-808", destB);
    expect(engine.activeInstanceCount).toBe(2);

    // Keep only sampled-kick-808 on destB
    engine.pruneUnused([{ instrumentId: "sampled-kick-808", destination: destB }]);
    expect(engine.activeInstanceCount).toBe(1);
    expect(created[0]!.instance.dispose).toHaveBeenCalledTimes(1);
    expect(created[1]!.instance.dispose).not.toHaveBeenCalled();

    // Triggering drum hit sends the TR-808 "kick" alias
    expect(engine.triggerDrumHit("sampled-kick-808", destB, 0.5, 0.9, 0)).toBe(true);
    expect(created[1]!.instance.start).toHaveBeenCalledWith(
      expect.objectContaining({ note: "kick", time: 0.5 }),
    );

    engine.disposeAll();
    expect(engine.activeInstanceCount).toBe(0);
    expect(created[1]!.instance.dispose).toHaveBeenCalledTimes(1);
  });

  it("auditions sampled presets through SampledInstrumentEngine via previewInstrumentPreset", async () => {
    const dest = createMockAudioNode();
    const sampledMock = {
      preload: vi.fn(async () => true),
      triggerNote: vi.fn(() => true),
      triggerDrumHit: vi.fn(() => true),
    };
    const synthMock = {
      triggerKick: vi.fn(),
      triggerSnare: vi.fn(),
      triggerHiHat: vi.fn(),
      triggerPercussion: vi.fn(),
      triggerSynthNote: vi.fn(),
      triggerPiano: vi.fn(),
      triggerGuitar: vi.fn(),
      triggerBass: vi.fn(),
      triggerMelodic: vi.fn(),
    };

    const grandPianoPreset = getInstrumentPreset("sampled-grand-piano")!;
    await previewInstrumentPreset(grandPianoPreset, {
      audioCtx: { state: "running", currentTime: 1.5, resume: vi.fn(async () => {}) },
      synth: synthMock,
      mixer: { getInsertInput: vi.fn(() => dest) },
      sampled: sampledMock,
    });

    expect(sampledMock.preload).toHaveBeenCalledWith("sampled-grand-piano", dest);
    expect(sampledMock.triggerNote).toHaveBeenCalledWith(
      "sampled-grand-piano",
      dest,
      1.5,
      60,
      0.4,
      0.85,
      0,
    );
    expect(synthMock.triggerMelodic).not.toHaveBeenCalled();
  });
});
