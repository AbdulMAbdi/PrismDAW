import { describe, expect, it } from "vitest";
import { encodePcmToWav } from "../wavEncoder";
import { renderProjectToWav } from "../offlineRenderer";

describe("Offline WAV Export (Phase 5)", () => {
  it("exports encodePcmToWav and renderProjectToWav stubs", () => {
    expect(encodePcmToWav([], 44100, 16)).toBeInstanceOf(Uint8Array);
    expect(typeof renderProjectToWav).toBe("function");
  });

  it.todo("writes a valid 44-byte RIFF/WAVE header matching sampleRate, channelCount, and bitDepth");
  it.todo("interleaves stereo Float32Array buffers and quantizes accurately to 16-bit PCM");
  it.todo("interleaves stereo Float32Array buffers and quantizes accurately to 24-bit PCM");
  it.todo("renders active pattern or full song arrangement offline via OfflineAudioContext + SynthEngine");
});
