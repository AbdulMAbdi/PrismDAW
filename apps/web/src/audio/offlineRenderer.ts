import type { RoomSnapshot, WavExportOptions } from "@prismdaw/shared";
import { encodePcmToWav } from "./wavEncoder";

export async function renderProjectToWav(
  snapshot: RoomSnapshot,
  options: WavExportOptions,
): Promise<Blob> {
  // TODO(audio): compute total duration from snapshot + options.scope ("pattern" | "song") + tail reverb decay
  // TODO(audio): create OfflineAudioContext(2, totalFrames, options.sampleRate) and instantiate new SynthEngine(offlineCtx)
  // TODO(audio): schedule all percussion steps and melodic PianoNote events onto offlineCtx, call startRendering(), extract channel Float32Arrays, and encode via encodePcmToWav(...)
  void snapshot;
  const wavBytes = encodePcmToWav([], options.sampleRate, options.bitDepth);
  return new Blob([wavBytes.slice().buffer], { type: "audio/wav" });
}
