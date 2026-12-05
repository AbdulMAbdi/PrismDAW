import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoothClip, SongClip } from "@prismdaw/shared";
import {
  BOOTH_AUTO_STOP_GRACE_SEC,
  buildBoothAudioConstraints,
  clearBoothBuffers,
  computeBoothAudibleDurationSec,
  computeBoothAutoStopDelayMs,
  computeBoothRecordingDurationSec,
  computeStartupTrimSec,
  getBoothBuffer,
  registerBoothBuffer,
  reverseAudioBuffer,
} from "../boothCapture";
import { scheduleSongBoothClipsAtStep } from "../engineSingleton";
import { useJamStore } from "@/store/useJamStore";

function createFakeAudioBuffer(channels: number[][], sampleRate = 44100): AudioBuffer {
  const data = channels.map((ch) => new Float32Array(ch));
  const length = data[0]?.length ?? 0;

  return {
    numberOfChannels: data.length,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData(channel: number) {
      return data[channel]!;
    },
    copyFromChannel() {
      throw new Error("Not implemented in test mock");
    },
    copyToChannel() {
      throw new Error("Not implemented in test mock");
    },
  } as unknown as AudioBuffer;
}

function createFakeAudioContext(): BaseAudioContext {
  return {
    createBuffer(numberOfChannels: number, length: number, sampleRate: number) {
      const channels = Array.from({ length: numberOfChannels }, () =>
        new Array<number>(length).fill(0),
      );
      return createFakeAudioBuffer(channels, sampleRate);
    },
  } as unknown as BaseAudioContext;
}

describe("Minimal Booth utilities & store", () => {
  beforeEach(() => {
    useJamStore.getState().clearBoothClips();
    clearBoothBuffers();
  });

  it("reverses an AudioBuffer sample-by-sample across all channels without mutating source", () => {
    const ctx = createFakeAudioContext();
    const source = createFakeAudioBuffer([
      [0.1, 0.2, 0.3, 0.4],
      [-1, -0.5, 0.5, 1],
    ]);

    const reversed = reverseAudioBuffer(ctx, source);

    expect(Array.from(reversed.getChannelData(0)).map((v) => Number(v.toFixed(2)))).toEqual([
      0.4, 0.3, 0.2, 0.1,
    ]);
    expect(Array.from(reversed.getChannelData(1)).map((v) => Number(v.toFixed(2)))).toEqual([
      1, 0.5, -0.5, -1,
    ]);
    // Source remains untouched
    expect(Array.from(source.getChannelData(0)).map((v) => Number(v.toFixed(2)))).toEqual([
      0.1, 0.2, 0.3, 0.4,
    ]);
  });

  it("clamps BoothClip parameters on add/update and cleans up runtime buffer on remove", () => {
    const fakeBuffer = createFakeAudioBuffer([[0, 0.5, -0.5, 0]], 4);
    registerBoothBuffer("booth-1", fakeBuffer);

    const clip: BoothClip = {
      id: "booth-1",
      name: "Vocal Take 1",
      durationSec: 2.0,
      startBar: -3,
      startOffsetSec: -1,
      trimStartSec: -0.5,
      trimEndSec: 5.0,
      gain: 9,
      reverbSend: 2,
      reversed: false,
      playbackRate: 4,
      filterType: "lowpass",
      filterFrequency: 99999,
    };

    useJamStore.getState().addBoothClip(clip);
    const stored = useJamStore.getState().boothClips[0]!;

    expect(stored.startBar).toBe(0);
    expect(stored.startOffsetSec).toBe(0);
    expect(stored.trimStartSec).toBe(0);
    expect(stored.trimEndSec).toBe(2.0);
    expect(stored.gain).toBe(1.5);
    expect(stored.reverbSend).toBe(1);
    expect(stored.playbackRate).toBe(1.5);
    expect(stored.filterFrequency).toBe(12000);
    expect(getBoothBuffer("booth-1")).toBe(fakeBuffer);

    useJamStore.getState().updateBoothClip("booth-1", {
      trimStartSec: 1.5,
      trimEndSec: 0.5,
      reversed: true,
      playbackRate: 0.1,
    });

    const updated = useJamStore.getState().boothClips[0]!;
    expect(updated.trimStartSec).toBe(1.5);
    expect(updated.trimEndSec).toBe(1.55);
    expect(updated.reversed).toBe(true);
    expect(updated.playbackRate).toBe(0.5);

    useJamStore.getState().removeBoothClip("booth-1");
    expect(useJamStore.getState().boothClips).toHaveLength(0);
    expect(getBoothBuffer("booth-1")).toBeUndefined();
  });

  it("builds low-latency Clean Mic constraints vs voice-DSP constraints", () => {
    expect(buildBoothAudioConstraints({ cleanMic: true })).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
    expect(buildBoothAudioConstraints({ cleanMic: false })).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });
    // Defaults to cleanMic = true for headphone monitoring
    expect(buildBoothAudioConstraints()).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
  });

  it("computes exact recording cutoff duration for pattern and song modes", () => {
    // At 120 BPM, 1 sixteenth = 0.125s -> 16 steps = 2.0s, 32 steps = 4.0s
    expect(
      computeBoothRecordingDurationSec({
        mode: "pattern",
        bpm: 120,
        activePatternLengthSteps: 16,
      }),
    ).toBeCloseTo(2.0, 6);

    expect(
      computeBoothRecordingDurationSec({
        mode: "pattern",
        bpm: 120,
        activePatternLengthSteps: 32,
      }),
    ).toBeCloseTo(4.0, 6);

    // At 120 BPM, 1 bar (16 steps) = 2.0s -> 4 bars = 8.0s
    expect(
      computeBoothRecordingDurationSec({
        mode: "song",
        bpm: 120,
        songLengthBars: 4,
      }),
    ).toBeCloseTo(8.0, 6);
  });

  it("computes startup latency trim safely within buffer bounds", () => {
    expect(computeStartupTrimSec(10.0, 10.08, 2.0)).toBeCloseTo(0.08, 6);
    expect(computeStartupTrimSec(10.0, 9.95, 2.0)).toBe(0);
    // Clamps so at least 0.05s remains playable
    expect(computeStartupTrimSec(10.0, 15.0, 2.0)).toBeCloseTo(1.95, 6);
  });

  it("adds a +1.0s (1000ms) grace buffer to auto-stop delay for pattern and song modes", () => {
    expect(BOOTH_AUTO_STOP_GRACE_SEC).toBe(1.0);

    const patternTargetSec = computeBoothRecordingDurationSec({
      mode: "pattern",
      bpm: 120,
      activePatternLengthSteps: 16,
    });
    expect(patternTargetSec).toBeCloseTo(2.0, 6);
    expect(computeBoothAutoStopDelayMs(patternTargetSec)).toBe(3000);

    const songTargetSec = computeBoothRecordingDurationSec({
      mode: "song",
      bpm: 120,
      songLengthBars: 4,
    });
    expect(songTargetSec).toBeCloseTo(8.0, 6);
    expect(computeBoothAutoStopDelayMs(songTargetSec)).toBe(9000);
  });

  it("computes audible preview duration accounting for trim bounds and playbackRate", () => {
    expect(
      computeBoothAudibleDurationSec({
        durationSec: 4.0,
        trimStartSec: 0.5,
        trimEndSec: 3.5,
        playbackRate: 1.0,
      }),
    ).toBeCloseTo(3.0, 6);

    expect(
      computeBoothAudibleDurationSec({
        durationSec: 4.0,
        trimStartSec: 0.5,
        trimEndSec: 3.5,
        playbackRate: 1.5,
      }),
    ).toBeCloseTo(2.0, 6);

    expect(
      computeBoothAudibleDurationSec({
        durationSec: 4.0,
        trimStartSec: 0.5,
        trimEndSec: 3.5,
        playbackRate: 0.5,
      }),
    ).toBeCloseTo(6.0, 6);
  });

  it("manages SongGrid Booth brush state, resets on selectPattern, and removes placed clips on delete", () => {
    const clip: BoothClip = {
      id: "booth-brush-1",
      name: "Vocal Hook",
      durationSec: 2.0,
      startBar: 0,
      startOffsetSec: 0,
      trimStartSec: 0,
      trimEndSec: 2.0,
      gain: 1,
      reverbSend: 0.2,
      reversed: false,
      playbackRate: 1,
      filterType: "none",
      filterFrequency: 2400,
    };

    const store = useJamStore.getState();
    store.addBoothClip(clip);
    store.setActiveSongBrushBoothClipId(clip.id);
    expect(useJamStore.getState().activeSongBrushBoothClipId).toBe(clip.id);

    // Place a Booth clip on SongGrid
    store.upsertSongClip({
      kind: "booth",
      boothClipId: clip.id,
      trackIndex: 1,
      startBar: 2,
      lengthBars: 1,
    });
    expect(
      useJamStore
        .getState()
        .songClips.some((c) => c.kind === "booth" && c.boothClipId === clip.id),
    ).toBe(true);

    // Selecting a pattern switches cleanly back to pattern brush
    const firstPatternId = Object.keys(useJamStore.getState().patterns)[0]!;
    useJamStore.getState().selectPattern(firstPatternId);
    expect(useJamStore.getState().activeSongBrushBoothClipId).toBeNull();

    // Deleting the Booth take cleans up its placed SongGrid clips and brush state
    useJamStore.getState().setActiveSongBrushBoothClipId(clip.id);
    useJamStore.getState().removeBoothClip(clip.id);
    expect(useJamStore.getState().activeSongBrushBoothClipId).toBeNull();
    expect(
      useJamStore
        .getState()
        .songClips.some((c) => c.kind === "booth" && c.boothClipId === clip.id),
    ).toBe(false);
  });

  it("schedules only placed SongGrid Booth clips once per bar downbeat and ignores unplaced takes", () => {
    const placedTake: BoothClip = {
      id: "booth-placed",
      name: "Placed Take",
      durationSec: 2.5,
      startBar: 0,
      startOffsetSec: 0.1,
      trimStartSec: 0.2,
      trimEndSec: 2.2,
      gain: 0.9,
      reverbSend: 0.3,
      reversed: true,
      playbackRate: 1.1,
      filterType: "lowpass",
      filterFrequency: 3200,
    };
    const unplacedTake: BoothClip = {
      ...placedTake,
      id: "booth-unplaced",
      name: "Unplaced Take",
    };

    const placedBuf = createFakeAudioBuffer([[0.1, 0.2, 0.3, 0.4]], 4);
    const unplacedBuf = createFakeAudioBuffer([[0.5, 0.6, 0.7, 0.8]], 4);
    const buffers = new Map<string, AudioBuffer>([
      [placedTake.id, placedBuf],
      [unplacedTake.id, unplacedBuf],
    ]);

    const songClips: SongClip[] = [
      {
        id: "sc-booth-1",
        kind: "booth",
        boothClipId: placedTake.id,
        trackIndex: 0,
        startBar: 2,
        lengthBars: 1,
      },
      {
        id: "sc-pat-1",
        kind: "pattern",
        patternId: "pat-1",
        trackIndex: 1,
        startBar: 0,
        lengthBars: 2,
      },
    ];

    const fakeSource = {} as AudioBufferSourceNode;
    const triggerBoothClip = vi.fn(() => fakeSource);
    const fakeEngine = { triggerBoothClip };

    // Step 0 (Bar 0): placedTake is on Bar 2, unplacedTake is NOT placed -> 0 triggers
    expect(
      scheduleSongBoothClipsAtStep(
        fakeEngine,
        songClips,
        [placedTake, unplacedTake],
        0,
        1.0,
        (id) => buffers.get(id),
      ),
    ).toHaveLength(0);
    expect(triggerBoothClip).not.toHaveBeenCalled();

    // Step 32 (Bar 2 downbeat): placedTake triggers once at eventTime + startOffsetSec
    const bar2Triggers = scheduleSongBoothClipsAtStep(
      fakeEngine,
      songClips,
      [placedTake, unplacedTake],
      32,
      5.0,
      (id) => buffers.get(id),
    );
    expect(bar2Triggers).toHaveLength(1);
    expect(triggerBoothClip).toHaveBeenCalledTimes(1);
    expect(triggerBoothClip).toHaveBeenCalledWith(placedBuf, placedTake, 5.1);

    // Step 33..47 (within Bar 2): must NOT re-trigger
    for (let step = 33; step <= 47; step += 1) {
      expect(
        scheduleSongBoothClipsAtStep(
          fakeEngine,
          songClips,
          [placedTake, unplacedTake],
          step,
          5.25,
          (id) => buffers.get(id),
        ),
      ).toHaveLength(0);
    }
    expect(triggerBoothClip).toHaveBeenCalledTimes(1);
  });
});
