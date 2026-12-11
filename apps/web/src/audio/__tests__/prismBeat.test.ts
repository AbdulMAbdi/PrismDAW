import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultMixerState,
  createDefaultPluginParams,
  createDefaultRoomSnapshot,
  createMixerEffectSlot,
  hasEnabledPrismBeatEffect,
  MIXER_PLUGIN_CATALOG,
  normalizeMixerEffectSlot,
  normalizeMixerState,
  normalizeRoomSnapshot,
  prismBeatLoopLengthToBeats,
} from "@prismdaw/shared";
import { evaluatePrismBeatCurve, PRISM_BEAT_MODES } from "@/audio/prismBeatCurve";
import { MixerEngine } from "@/audio/mixerEngine";
import { useJamStore } from "@/store/useJamStore";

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
  return {
    sampleRate: 48000,
    currentTime: 0,
    destination: createMockAudioNode(),
    createGain: vi.fn(() => ({
      ...createMockAudioNode(),
      gain: createMockAudioParam(1),
    })),
    createStereoPanner: vi.fn(() => ({
      ...createMockAudioNode(),
      pan: createMockAudioParam(0),
    })),
    createAnalyser: vi.fn(() => ({
      ...createMockAudioNode(),
      fftSize: 256,
      smoothingTimeConstant: 0.7,
      getFloatTimeDomainData: vi.fn(),
    })),
  } as unknown as BaseAudioContext;
}

describe("Phase C: PrismBeat schema, normalization, and backwards compatibility", () => {
  it("registers PrismBeat in MIXER_PLUGIN_CATALOG with expected default params", () => {
    const entry = MIXER_PLUGIN_CATALOG.find((p) => p.type === "prismbeat");
    expect(entry).toBeDefined();
    expect(entry?.label).toBe("PrismBeat");

    const defaults = createDefaultPluginParams("prismbeat");
    expect(defaults).toEqual({
      mode: "halftime",
      mix: 1.0,
      loopLength: "1",
      smooth: 0.15,
    });
  });

  it("normalizes and clamps invalid prismbeat slot parameters safely", () => {
    const normalized = normalizeMixerEffectSlot(
      {
        id: "fx-pb-1",
        type: "prismbeat",
        enabled: true,
        params: {
          mode: "invalid-mode",
          mix: 4.5,
          loopLength: "99",
          smooth: -0.5,
        },
      },
      "fallback-id",
    );

    expect(normalized).toEqual({
      id: "fx-pb-1",
      type: "prismbeat",
      enabled: true,
      params: {
        mode: "halftime",
        mix: 1,
        loopLength: "1",
        smooth: 0,
      },
    });
  });

  it("preserves backwards compatibility with legacy snapshots lacking prismbeat or mixer", () => {
    const legacy = createDefaultRoomSnapshot("legacy-pb");
    delete legacy.mixer;
    const normalized = normalizeRoomSnapshot(legacy);
    expect(normalized.mixer).toBeUndefined();
    expect(hasEnabledPrismBeatEffect(normalized.mixer)).toBe(false);

    const mixer = createDefaultMixerState();
    expect(hasEnabledPrismBeatEffect(mixer)).toBe(false);
    mixer.inserts[2]!.effects.push(createMixerEffectSlot("prismbeat", "pb-1"));
    expect(hasEnabledPrismBeatEffect(mixer)).toBe(true);
    mixer.inserts[2]!.effects[0]!.enabled = false;
    expect(hasEnabledPrismBeatEffect(mixer)).toBe(false);
  });
});

describe("Phase C: PrismBeat store actions & curve evaluation", () => {
  beforeEach(() => {
    const fresh = createDefaultRoomSnapshot("test-pb-store");
    useJamStore.setState({
      channels: fresh.channels,
      patterns: fresh.patterns,
      songClips: fresh.songClips,
      transport: fresh.transport,
      mixer: normalizeMixerState(fresh.mixer),
    });
  });

  it("supports adding, updating, toggling, and removing a prismbeat slot in useJamStore", () => {
    const store = useJamStore.getState();
    store.addMixerEffect(2, "prismbeat");

    let insert2 = useJamStore.getState().mixer.inserts[2]!;
    expect(insert2.effects).toHaveLength(1);
    const slot = insert2.effects[0]!;
    expect(slot.type).toBe("prismbeat");
    if (slot.type === "prismbeat") {
      expect(slot.params.mode).toBe("halftime");
    }

    store.updateMixerEffectParams(2, slot.id, {
      mode: "pump",
      mix: 0.75,
      loopLength: "2",
      smooth: 0.35,
    });
    insert2 = useJamStore.getState().mixer.inserts[2]!;
    const updated = insert2.effects[0]!;
    if (updated.type === "prismbeat") {
      expect(updated.params).toEqual({
        mode: "pump",
        mix: 0.75,
        loopLength: "2",
        smooth: 0.35,
      });
    }

    store.toggleMixerEffect(2, slot.id);
    expect(useJamStore.getState().mixer.inserts[2]!.effects[0]!.enabled).toBe(false);

    store.removeMixerEffect(2, slot.id);
    expect(useJamStore.getState().mixer.inserts[2]!.effects).toHaveLength(0);
  });

  it("evaluates bounded 0..1 curve values across all 6 modes and loop lengths", () => {
    expect(prismBeatLoopLengthToBeats("1/2")).toBe(2);
    expect(prismBeatLoopLengthToBeats("1")).toBe(4);
    expect(prismBeatLoopLengthToBeats("2")).toBe(8);

    for (const meta of PRISM_BEAT_MODES) {
      for (const loopLength of ["1/2", "1", "2"] as const) {
        for (const phase of [0, 0.1, 0.25, 0.5, 0.75, 0.95]) {
          const val = evaluatePrismBeatCurve(meta.mode, phase, loopLength);
          expect(val).toBeGreaterThanOrEqual(0);
          expect(val).toBeLessThanOrEqual(1);
        }
      }
    }

    // Pump should dip sharply right after the beat and recover near the end of the beat
    expect(evaluatePrismBeatCurve("pump", 0.01, "1")).toBeLessThan(0.2);
    expect(evaluatePrismBeatCurve("pump", 0.24, "1")).toBeGreaterThan(0.9);
  });

  it("falls back gracefully in MixerEngine when AudioWorklet is unavailable", async () => {
    const ctx = createMockAudioContext();
    const mixerEngine = new MixerEngine(ctx, { enableMeters: false });

    const workletReady = await mixerEngine.ensurePrismBeatWorklet();
    expect(workletReady).toBe(false);

    const mixerState = createDefaultMixerState();
    const slot = createMixerEffectSlot("prismbeat", "pb-fallback");
    if (slot.type === "prismbeat") {
      slot.params.mode = "pump";
      slot.params.mix = 0.8;
    }
    mixerState.inserts[1]!.effects.push(slot);

    expect(() => mixerEngine.applyState(mixerState, 128)).not.toThrow();
    expect(() => mixerEngine.setTransportState(true, true)).not.toThrow();
    expect(() => mixerEngine.setTransportState(false, true)).not.toThrow();

    mixerEngine.dispose();
  });
});
