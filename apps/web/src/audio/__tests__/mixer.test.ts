import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultMixerState,
  createDefaultRoomSnapshot,
  createMixerEffectSlot,
  MIXER_INSERT_COUNT,
  MIXER_MAX_FX_SLOTS,
  normalizeMixerState,
  normalizeRoomSnapshot,
  resolvePatternChannels,
  sanitizeSharedPreviewInput,
} from "@prismdaw/shared";
import { getInsertEffectiveGain } from "@/audio/mixerEngine";
import { renderProjectToWav } from "@/audio/offlineRenderer";
import { useJamStore } from "@/store/useJamStore";

class MockMixerOfflineAudioContext {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  readonly currentTime = 0;
  readonly destination = { connect: vi.fn(), disconnect: vi.fn() };
  delayCount = 0;
  shaperCount = 0;
  filterCount = 0;
  compressorCount = 0;

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
  }

  createGain() {
    return {
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
        cancelScheduledValues: vi.fn(),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createDynamicsCompressor() {
    this.compressorCount += 1;
    return {
      threshold: { value: -10, setValueAtTime: vi.fn() },
      knee: { value: 12, setValueAtTime: vi.fn() },
      ratio: { value: 4, setValueAtTime: vi.fn() },
      attack: { value: 0.003, setValueAtTime: vi.fn() },
      release: { value: 0.25, setValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createAnalyser() {
    return {
      fftSize: 256,
      smoothingTimeConstant: 0.7,
      getFloatTimeDomainData: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createConvolver() {
    return {
      buffer: null,
      normalize: true,
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createDelay() {
    this.delayCount += 1;
    return {
      delayTime: { value: 0.25, setValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createBiquadFilter() {
    this.filterCount += 1;
    return {
      type: "lowpass",
      frequency: {
        value: 1000,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      Q: { value: 1, setValueAtTime: vi.fn() },
      gain: { value: 0, setValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createStereoPanner() {
    return {
      pan: { value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createWaveShaper() {
    this.shaperCount += 1;
    return {
      curve: null,
      oversample: "none",
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createOscillator() {
    return {
      type: "sine",
      frequency: {
        value: 440,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      detune: { value: 0, setValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
  }

  createBuffer(numChannels: number, length: number, sampleRate: number) {
    const channelData = Array.from({ length: numChannels }, () => new Float32Array(length));
    return {
      numberOfChannels: numChannels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (idx: number) => channelData[idx] ?? new Float32Array(length),
    };
  }

  createBufferSource() {
    return {
      buffer: null,
      playbackRate: { value: 1, setValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
  }

  async startRendering() {
    return this.createBuffer(this.numberOfChannels, this.length, this.sampleRate);
  }
}

describe("Prism Mixer — state, backward compatibility, FX slots, and offline WAV export", () => {
  beforeEach(() => {
    const fresh = createDefaultRoomSnapshot("room-mixer-test");
    useJamStore.setState({
      channels: fresh.channels,
      patterns: fresh.patterns,
      songClips: [],
      transport: fresh.transport,
      mixer: createDefaultMixerState(),
      isMixerOpen: false,
      selectedMixerInsertId: 0,
      localUserId: "usr-local",
      presence: [],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hydrates legacy snapshots and shared previews missing mixer/mixerTrack safely to neutral defaults", () => {
    const legacy = createDefaultRoomSnapshot("legacy-no-mixer");
    delete legacy.mixer;

    const normalized = normalizeRoomSnapshot(legacy);
    expect(normalized.mixer).toBeUndefined();
    expect(resolvePatternChannels(normalized.patterns["pat-1"]).kick?.mixerTrack ?? 0).toBe(0);

    const hydratedMixer = normalizeMixerState(normalized.mixer);
    expect(Object.keys(hydratedMixer.inserts)).toHaveLength(MIXER_INSERT_COUNT + 1);
    expect(hydratedMixer.inserts[0]?.name).toBe("Master");
    expect(hydratedMixer.inserts[0]?.volume).toBe(1);
    expect(hydratedMixer.inserts[1]?.effects).toEqual([]);

    const shareRes = sanitizeSharedPreviewInput(
      {
        studioName: "Legacy Share",
        creatorName: "Producer",
        theme: "obsidian",
        bpm: 120,
        patterns: legacy.patterns,
        songGrid: [],
      },
      "share00001",
    );
    expect(shareRes.ok).toBe(true);
    if (shareRes.ok) {
      expect(shareRes.snapshot.mixer).toBeUndefined();
    }
  });

  it("handles per-pattern channel routing, mute/solo gain logic, and 4-slot FX CRUD", () => {
    const store = useJamStore.getState();

    // Route Kick to Insert 1 on Pattern 1
    store.setChannelMixerTrack("kick", 1, "pat-1");
    expect(resolvePatternChannels(useJamStore.getState().patterns["pat-1"]).kick?.mixerTrack).toBe(1);

    // Mute / Solo effective gain
    useJamStore.getState().updateMixerInsert(1, { solo: true, volume: 0.8 });
    useJamStore.getState().updateMixerInsert(2, { volume: 0.9 });
    const soloedMixer = useJamStore.getState().mixer;
    expect(getInsertEffectiveGain(soloedMixer, 1)).toBe(0.8);
    expect(getInsertEffectiveGain(soloedMixer, 2)).toBe(0);
    expect(getInsertEffectiveGain(soloedMixer, 0)).toBe(1);

    // Add up to 4 FX slots, toggle bypass, update params, and remove
    useJamStore.getState().addMixerEffect(1, "softclipper");
    useJamStore.getState().addMixerEffect(1, "eq");
    useJamStore.getState().addMixerEffect(1, "delay");
    useJamStore.getState().addMixerEffect(1, "reverb");
    // 5th add is ignored (4-slot cap)
    useJamStore.getState().addMixerEffect(1, "limiter");

    const effects = useJamStore.getState().mixer.inserts[1]?.effects ?? [];
    expect(effects).toHaveLength(MIXER_MAX_FX_SLOTS);
    const clipId = effects[0]!.id;

    useJamStore.getState().toggleMixerEffect(1, clipId);
    expect(useJamStore.getState().mixer.inserts[1]?.effects[0]?.enabled).toBe(false);

    useJamStore.getState().updateMixerEffectParams(1, clipId, { drive: 6.5 });
    const updatedClip = useJamStore.getState().mixer.inserts[1]?.effects[0];
    if (updatedClip?.type === "softclipper") {
      expect(updatedClip.params.drive).toBe(6.5);
    }

    useJamStore.getState().removeMixerEffect(1, clipId);
    expect(useJamStore.getState().mixer.inserts[1]?.effects).toHaveLength(3);
  });

  it("renders OfflineAudioContext WAV cleanly with both default mixer and active Insert + Master FX", async () => {
    const contexts: MockMixerOfflineAudioContext[] = [];
    vi.stubGlobal(
      "OfflineAudioContext",
      class extends MockMixerOfflineAudioContext {
        constructor(c: number, l: number, sr: number) {
          super(c, l, sr);
          contexts.push(this);
        }
      },
    );

    // 1. Default empty mixer (legacy-compatible)
    const defaultSnap = createDefaultRoomSnapshot("export-default");
    defaultSnap.patterns["pat-1"]!.stepsByChannel.kick![0]!.active = true;
    const defaultWav = await renderProjectToWav(defaultSnap, {
      scope: "pattern",
      sampleRate: 48000,
      bitDepth: 24,
    });
    expect(defaultWav.size).toBeGreaterThan(44);

    // 2. Active FX on Insert 1 (Soft Clipper + EQ), Insert 2 (Delay + Reverb), and Master (Limiter)
    const fxSnap = createDefaultRoomSnapshot("export-with-fx");
    fxSnap.patterns["pat-1"]!.channels!.kick!.mixerTrack = 1;
    fxSnap.patterns["pat-1"]!.channels!.piano!.mixerTrack = 2;
    fxSnap.patterns["pat-1"]!.stepsByChannel.kick![0]!.active = true;
    fxSnap.patterns["pat-1"]!.notesByChannel.piano = [
      { id: "n-fx-1", midi: 60, startStep: 0, durationSteps: 4, velocity: 0.85 },
    ];
    const mixer = createDefaultMixerState();
    mixer.inserts[1]!.effects = [
      createMixerEffectSlot("softclipper", "fx-clip"),
      createMixerEffectSlot("eq", "fx-eq"),
    ];
    mixer.inserts[2]!.effects = [
      createMixerEffectSlot("delay", "fx-delay"),
      createMixerEffectSlot("reverb", "fx-reverb"),
    ];
    mixer.inserts[0]!.effects = [createMixerEffectSlot("limiter", "fx-master-lim")];
    fxSnap.mixer = mixer;

    const fxWav = await renderProjectToWav(fxSnap, {
      scope: "pattern",
      sampleRate: 48000,
      bitDepth: 24,
    });
    expect(fxWav.size).toBeGreaterThan(44);

    const fxCtx = contexts[1]!;
    expect(fxCtx.shaperCount).toBeGreaterThanOrEqual(1);
    expect(fxCtx.delayCount).toBeGreaterThanOrEqual(1);
    expect(fxCtx.filterCount).toBeGreaterThanOrEqual(4); // 3 EQ bands + delay tone + reverb low-cut
    expect(fxCtx.compressorCount).toBeGreaterThanOrEqual(2); // SynthEngine + Master Limiter
  });
});
