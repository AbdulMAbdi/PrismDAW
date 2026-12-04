import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultRoomSnapshot } from "@prismdaw/shared";
import { encodePcmToWav } from "../wavEncoder";
import { renderProjectToWav } from "../offlineRenderer";

const mockTriggerKick = vi.fn();
const mockTriggerSnare = vi.fn();
const mockTriggerHiHat = vi.fn();
const mockTriggerSynthNote = vi.fn();
const mockTriggerPiano = vi.fn();
const mockTriggerGuitar = vi.fn();

vi.mock("../synthEngine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../synthEngine")>();
  class MockSynthEngine {
    constructor(_ctx: BaseAudioContext) { }
    triggerKick = mockTriggerKick;
    triggerSnare = mockTriggerSnare;
    triggerHiHat = mockTriggerHiHat;
    triggerSynthNote = mockTriggerSynthNote;
    triggerPiano = mockTriggerPiano;
    triggerGuitar = mockTriggerGuitar;
  }
  return {
    ...actual,
    SynthEngine: MockSynthEngine,
  };
});

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

function readInt24LE(bytes: Uint8Array, offset: number): number {
  const b0 = bytes[offset] ?? 0;
  const b1 = bytes[offset + 1] ?? 0;
  const b2 = bytes[offset + 2] ?? 0;
  const unsigned = b0 | (b1 << 8) | (b2 << 16);
  return (unsigned & 0x800000) !== 0 ? unsigned - 0x1000000 : unsigned;
}

describe("Offline WAV Export (Phase 5)", () => {
  const originalOfflineAudioContext = globalThis.OfflineAudioContext;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (originalOfflineAudioContext === undefined) {
      delete (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext;
    } else {
      globalThis.OfflineAudioContext = originalOfflineAudioContext;
    }
  });

  it("validates channels, sampleRate, and bitDepth in encodePcmToWav", () => {
    expect(() => encodePcmToWav([], 44100, 16)).toThrow(/at least one audio channel/i);
    expect(() => encodePcmToWav([new Float32Array(0)], 44100, 16)).toThrow(/non-empty/i);
    expect(() =>
      encodePcmToWav([new Float32Array(4), new Float32Array(2)], 44100, 16),
    ).toThrow(/does not match/i);
    expect(() => encodePcmToWav([new Float32Array(4)], 0, 16)).toThrow(/Invalid sampleRate/i);
  });

  it("writes a valid 44-byte RIFF/WAVE header matching sampleRate, channelCount, and bitDepth", () => {
    const left = new Float32Array([0, 0.25, -0.25, 0.5]);
    const right = new Float32Array([0, -0.25, 0.25, -0.5]);

    const wav = encodePcmToWav([left, right], 48000, 24);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);

    const expectedDataBytes = 4 * 2 * 3; // 4 frames * 2 channels * 3 bytes/sample = 24
    expect(wav.byteLength).toBe(44 + expectedDataBytes);

    expect(readAscii(wav, 0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + expectedDataBytes);
    expect(readAscii(wav, 8, 4)).toBe("WAVE");
    expect(readAscii(wav, 12, 4)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16); // PCM fmt chunk size
    expect(view.getUint16(20, true)).toBe(1); // Linear PCM
    expect(view.getUint16(22, true)).toBe(2); // Stereo
    expect(view.getUint32(24, true)).toBe(48000); // Sample rate
    expect(view.getUint32(28, true)).toBe(48000 * 6); // Byte rate
    expect(view.getUint16(32, true)).toBe(6); // Block align (2 * 3)
    expect(view.getUint16(34, true)).toBe(24); // Bit depth
    expect(readAscii(wav, 36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(expectedDataBytes);

    // Odd-byte data length (mono 24-bit, 3 frames = 9 bytes) gets 1 RIFF pad byte
    const monoOdd = encodePcmToWav([new Float32Array([0, 0.5, -0.5])], 44100, 24);
    const monoView = new DataView(monoOdd.buffer, monoOdd.byteOffset, monoOdd.byteLength);
    expect(monoOdd.byteLength).toBe(44 + 9 + 1);
    expect(monoView.getUint32(4, true)).toBe(36 + 9 + 1);
    expect(monoView.getUint32(40, true)).toBe(9);
  });

  it("interleaves stereo Float32Array buffers and quantizes accurately to 16-bit PCM", () => {
    const left = new Float32Array([-1.0, 0.0, 1.0, 1.5]);
    const right = new Float32Array([1.0, -0.5, -1.5, Number.NaN]);

    const wav = encodePcmToWav([left, right], 44100, 16);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);

    // Frame 0: L=-1.0 (-32768), R=1.0 (32767)
    expect(view.getInt16(44, true)).toBe(-32768);
    expect(view.getInt16(46, true)).toBe(32767);

    // Frame 1: L=0.0 (0), R=-0.5 (-16384)
    expect(view.getInt16(48, true)).toBe(0);
    expect(view.getInt16(50, true)).toBe(-16384);

    // Frame 2: L=1.0 (32767), R=-1.5 clamped (-32768)
    expect(view.getInt16(52, true)).toBe(32767);
    expect(view.getInt16(54, true)).toBe(-32768);

    // Frame 3: L=1.5 clamped (32767), R=NaN -> 0
    expect(view.getInt16(56, true)).toBe(32767);
    expect(view.getInt16(58, true)).toBe(0);
  });

  it("interleaves stereo Float32Array buffers and quantizes accurately to 24-bit PCM", () => {
    const left = new Float32Array([-1.0, 0.0, 1.0]);
    const right = new Float32Array([1.0, -0.5, -1.25]);

    const wav = encodePcmToWav([left, right], 44100, 24);

    // Frame 0: L=-8388608, R=8388607
    expect(readInt24LE(wav, 44)).toBe(-8388608);
    expect(readInt24LE(wav, 47)).toBe(8388607);

    // Frame 1: L=0, R=-4194304
    expect(readInt24LE(wav, 50)).toBe(0);
    expect(readInt24LE(wav, 53)).toBe(-4194304);

    // Frame 2: L=8388607, R=-1.25 clamped (-8388608)
    expect(readInt24LE(wav, 56)).toBe(8388607);
    expect(readInt24LE(wav, 59)).toBe(-8388608);
  });

  it("renders active pattern and full song arrangement offline via OfflineAudioContext + SynthEngine", async () => {
    const constructedContexts: Array<{
      numberOfChannels: number;
      length: number;
      sampleRate: number;
    }> = [];

    class MockOfflineAudioContext {
      readonly numberOfChannels: number;
      readonly length: number;
      readonly sampleRate: number;

      constructor(numberOfChannels: number, length: number, sampleRate: number) {
        this.numberOfChannels = numberOfChannels;
        this.length = length;
        this.sampleRate = sampleRate;
        constructedContexts.push({ numberOfChannels, length, sampleRate });
      }

      async startRendering(): Promise<AudioBuffer> {
        const left = new Float32Array([0.1, -0.1, 0.2, -0.2]);
        const right = new Float32Array([0.1, -0.1, 0.2, -0.2]);
        return {
          numberOfChannels: 2,
          length: 4,
          sampleRate: this.sampleRate,
          duration: 4 / this.sampleRate,
          getChannelData: (ch: number) => (ch === 0 ? left : right),
        } as unknown as AudioBuffer;
      }
    }

    globalThis.OfflineAudioContext =
      MockOfflineAudioContext as unknown as typeof OfflineAudioContext;

    const snapshot = createDefaultRoomSnapshot("jam-test");
    const pat1 = snapshot.patterns["pat-1"];
    expect(pat1).toBeDefined();
    if (!pat1) return;

    // Seed a kick on step 0 and a synth note on step 4 with reverb
    const kickSteps = pat1.stepsByChannel["kick"];
    if (kickSteps?.[0]) {
      kickSteps[0].active = true;
      kickSteps[0].velocity = 0.9;
    }
    pat1.notesByChannel["synth"] = [
      { id: "note-1", midi: 60, startStep: 4, durationSteps: 2, velocity: 0.8 },
    ];
    pat1.reverbByChannel = { ...pat1.reverbByChannel, kick: 0.25, synth: 0.4 };

    // 1. Render active pattern scope
    const patternBlob = await renderProjectToWav(snapshot, {
      scope: "pattern",
      sampleRate: 44100,
      bitDepth: 16,
    });

    expect(patternBlob.type).toBe("audio/wav");
    const patternBytes = new Uint8Array(await patternBlob.arrayBuffer());
    expect(readAscii(patternBytes, 0, 4)).toBe("RIFF");
    expect(readAscii(patternBytes, 8, 4)).toBe("WAVE");
    expect(constructedContexts[0]?.numberOfChannels).toBe(2);
    expect(constructedContexts[0]?.sampleRate).toBe(44100);
    expect(mockTriggerKick).toHaveBeenCalledTimes(1);
    expect(mockTriggerSynthNote).toHaveBeenCalledTimes(1);

    // 2. Render full song scope with 2 sequential 1-bar clips
    vi.clearAllMocks();
    snapshot.songClips = [
      { id: "clip-1", patternId: "pat-1", trackIndex: 0, startBar: 0, lengthBars: 1 },
      { id: "clip-2", patternId: "pat-1", trackIndex: 0, startBar: 1, lengthBars: 1 },
    ];

    const songBlob = await renderProjectToWav(snapshot, {
      scope: "song",
      sampleRate: 48000,
      bitDepth: 24,
    });

    expect(songBlob.type).toBe("audio/wav");
    expect(constructedContexts[1]?.sampleRate).toBe(48000);
    expect(mockTriggerKick).toHaveBeenCalledTimes(2);
    expect(mockTriggerSynthNote).toHaveBeenCalledTimes(2);
  });
});