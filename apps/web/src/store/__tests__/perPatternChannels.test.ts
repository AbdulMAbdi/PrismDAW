import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultChannels,
  createDefaultRoomSnapshot,
  normalizeRoomSnapshot,
  resolvePatternChannels,
} from "@prismdaw/shared";
import type { Channel, Pattern, RoomSnapshot } from "@prismdaw/shared";
import { renderProjectToWav } from "@/audio/offlineRenderer";
import { useJamStore } from "@/store/useJamStore";

class MockOfflineAudioContext {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  readonly destination = { connect: vi.fn(), disconnect: vi.fn() };
  oscillatorCount = 0;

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
      fftSize: 2048,
      smoothingTimeConstant: 0.8,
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

  createBiquadFilter() {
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
      pan: { value: 0, setValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createWaveShaper() {
    return {
      curve: null,
      oversample: "none",
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  createOscillator() {
    this.oscillatorCount += 1;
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

describe("per-pattern channel ownership, migration, and Song Mode WAV export", () => {
  beforeEach(() => {
    const fresh = createDefaultRoomSnapshot("room-per-pattern");
    useJamStore.setState({
      channels: fresh.channels,
      patterns: fresh.patterns,
      songClips: [],
      transport: fresh.transport,
      selectedPianoChannelId: "piano",
      localUserId: "usr-local",
      presence: [],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("isolates add, remove, reorder, volume, and reverb changes between patterns", () => {
    const store = useJamStore.getState();
    const pat1InitialCount = Object.keys(
      resolvePatternChannels(useJamStore.getState().patterns["pat-1"]),
    ).length;

    // Create Pattern 2 (clones Pattern 1's lineup with empty steps/notes)
    store.createPattern("Pattern 2");
    const pat2Id = useJamStore.getState().transport.activePatternId!;
    expect(pat2Id).not.toBe("pat-1");

    // 1. Add a new channel ONLY to Pattern 2
    useJamStore.getState().addChannel("clap", pat2Id);
    const afterAdd = useJamStore.getState();
    const pat1ChannelsAfterAdd = resolvePatternChannels(afterAdd.patterns["pat-1"]);
    const pat2ChannelsAfterAdd = resolvePatternChannels(afterAdd.patterns[pat2Id]);

    expect(Object.keys(pat1ChannelsAfterAdd)).toHaveLength(pat1InitialCount);
    expect(Object.keys(pat2ChannelsAfterAdd)).toHaveLength(pat1InitialCount + 1);
    const addedClap = Object.values(pat2ChannelsAfterAdd).find((ch) => ch.instrumentId === "clap");
    expect(addedClap).toBeDefined();
    expect(pat1ChannelsAfterAdd[addedClap!.id]).toBeUndefined();

    // 2. Remove "guitar" ONLY from Pattern 2
    useJamStore.getState().removeChannel("guitar", pat2Id);
    const afterRemove = useJamStore.getState();
    expect(resolvePatternChannels(afterRemove.patterns["pat-1"]).guitar).toBeDefined();
    expect(resolvePatternChannels(afterRemove.patterns[pat2Id]).guitar).toBeUndefined();

    // 3. Reorder channels ONLY in Pattern 2
    const pat2Ids = Object.keys(resolvePatternChannels(afterRemove.patterns[pat2Id]));
    const reversedPat2Ids = [...pat2Ids].reverse();
    useJamStore.getState().reorderChannels(reversedPat2Ids, pat2Id);
    const afterReorder = useJamStore.getState();
    expect(resolvePatternChannels(afterReorder.patterns["pat-1"]).kick?.order).toBe(0);
    expect(
      resolvePatternChannels(afterReorder.patterns[pat2Id])[reversedPat2Ids[0]!]?.order,
    ).toBe(0);

    // 4. Adjust volume & reverb on Pattern 2 without affecting Pattern 1
    useJamStore.getState().setChannelVolume("kick", 0.35, pat2Id);
    useJamStore.getState().setChannelReverbSend("kick", 0.65);
    const afterMix = useJamStore.getState();
    expect(afterMix.patterns[pat2Id]?.volumeByChannel?.kick).toBe(0.35);
    expect(afterMix.patterns[pat2Id]?.reverbByChannel?.kick).toBe(0.65);
    expect(afterMix.patterns["pat-1"]?.volumeByChannel?.kick).not.toBe(0.35);
    expect(afterMix.patterns["pat-1"]?.reverbByChannel?.kick).toBe(0);
  });

  it("migrates legacy global-channel JSON snapshots into isolated per-pattern channel maps", () => {
    const legacyChannels = createDefaultChannels();
    const legacySnapshot: RoomSnapshot = {
      roomId: "legacy-room",
      songTitle: "Legacy Track",
      channels: legacyChannels,
      patterns: {
        "pat-a": {
          id: "pat-a",
          name: "Legacy A",
          color: "#8b5cf6",
          lengthSteps: 16,
          lockedByUserId: null,
          stepsByChannel: {},
          notesByChannel: {},
          reverbByChannel: { kick: 0.25 },
          volumeByChannel: { kick: 0.5 },
        },
        "pat-b": {
          id: "pat-b",
          name: "Legacy B",
          color: "#06b6d4",
          lengthSteps: 16,
          lockedByUserId: null,
          stepsByChannel: {},
          notesByChannel: {},
          reverbByChannel: { kick: 0.8 },
          volumeByChannel: { kick: 0.9 },
        },
      },
      songClips: [],
      transport: createDefaultRoomSnapshot().transport,
      shaderUniforms: createDefaultRoomSnapshot().shaderUniforms,
      presence: [],
      chatMessages: [],
    };

    const migrated = normalizeRoomSnapshot(legacySnapshot);
    const patAChannels = migrated.patterns["pat-a"]?.channels;
    const patBChannels = migrated.patterns["pat-b"]?.channels;

    expect(patAChannels).toBeDefined();
    expect(patBChannels).toBeDefined();
    expect(patAChannels).not.toBe(patBChannels);
    expect(patAChannels?.kick).not.toBe(patBChannels?.kick);
    expect(migrated.patterns["pat-a"]?.volumeByChannel?.kick).toBe(0.5);
    expect(migrated.patterns["pat-b"]?.volumeByChannel?.kick).toBe(0.9);
    expect(migrated.patterns["pat-a"]?.reverbByChannel?.kick).toBe(0.25);
    expect(migrated.patterns["pat-b"]?.reverbByChannel?.kick).toBe(0.8);
  });

  it("renders Song Mode WAV export across patterns with completely distinct channel lineups", async () => {
    const createdContexts: MockOfflineAudioContext[] = [];
    vi.stubGlobal(
      "OfflineAudioContext",
      class extends MockOfflineAudioContext {
        constructor(c: number, l: number, sr: number) {
          super(c, l, sr);
          createdContexts.push(this);
        }
      },
    );

    const kickOnlyChannel: Channel = {
      id: "kick-p1",
      instrumentId: "kick",
      name: "Kick P1",
      kind: "kick",
      color: "#22d3ee",
      volume: 0.9,
      pan: 0,
      reverbSend: 0,
      muted: false,
      solo: false,
      order: 0,
    };

    const synthOnlyChannel: Channel = {
      id: "synth-p2",
      instrumentId: "synth",
      name: "Lead P2",
      kind: "synth",
      color: "#a78bfa",
      volume: 0.85,
      pan: 0,
      reverbSend: 0.2,
      muted: false,
      solo: false,
      order: 0,
    };

    const pat1: Pattern = {
      id: "pat-1",
      name: "Drums Only",
      color: "#8b5cf6",
      lengthSteps: 16,
      lockedByUserId: null,
      channels: { "kick-p1": kickOnlyChannel },
      stepsByChannel: {
        "kick-p1": Array.from({ length: 16 }, (_, idx) => ({
          index: idx,
          active: idx % 4 === 0,
          velocity: 0.9,
        })),
      },
      notesByChannel: {},
      reverbByChannel: { "kick-p1": 0 },
      volumeByChannel: { "kick-p1": 0.9 },
    };

    const pat2: Pattern = {
      id: "pat-2",
      name: "Synth Only",
      color: "#06b6d4",
      lengthSteps: 16,
      lockedByUserId: null,
      channels: { "synth-p2": synthOnlyChannel },
      stepsByChannel: {},
      notesByChannel: {
        "synth-p2": [
          { id: "n-1", midi: 60, startStep: 0, durationSteps: 4, velocity: 0.85 },
          { id: "n-2", midi: 67, startStep: 8, durationSteps: 4, velocity: 0.85 },
        ],
      },
      reverbByChannel: { "synth-p2": 0.2 },
      volumeByChannel: { "synth-p2": 0.85 },
    };

    const snapshot: RoomSnapshot = {
      ...createDefaultRoomSnapshot("room-song-export"),
      // Deliberately set top-level channels to ONLY pat1's channel to prove pat2 uses its own channels
      channels: { "kick-p1": kickOnlyChannel },
      patterns: { "pat-1": pat1, "pat-2": pat2 },
      songClips: [
        { id: "clip-1", kind: "pattern", patternId: "pat-1", trackIndex: 0, startBar: 0, lengthBars: 1 },
        { id: "clip-2", kind: "pattern", patternId: "pat-2", trackIndex: 0, startBar: 1, lengthBars: 1 },
      ],
    };

    const wavBlob = await renderProjectToWav(snapshot, {
      scope: "song",
      sampleRate: 44100,
      bitDepth: 16,
    });

    expect(wavBlob.size).toBeGreaterThan(44);
    expect(createdContexts).toHaveLength(1);
    // 4 kicks in bar 0 + 2 synth notes in bar 1 -> oscillators were scheduled for both patterns
    expect(createdContexts[0]!.oscillatorCount).toBeGreaterThanOrEqual(6);
  });
});
