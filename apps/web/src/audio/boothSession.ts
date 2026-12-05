import type { BoothClip } from "@prismdaw/shared";
import {
  BOOTH_AUTO_STOP_GRACE_SEC,
  BoothRecorder,
  computeBoothAutoStopDelayMs,
  computeBoothRecordingDurationSec,
  computeStartupTrimSec,
  decodeRecordedBlob,
  registerBoothBuffer,
} from "./boothCapture";
import {
  getAudioEngine,
  seekTransport,
  startTransportPlayback,
  stopActiveBoothSources,
  stopTransportPlayback,
} from "./engineSingleton";
import { useJamStore } from "@/store/useJamStore";

const recorder = new BoothRecorder();

let autoStopTimer: ReturnType<typeof setTimeout> | null = null;
let pendingReplaceClipId: string | null = null;
let playbackStartAudioTime = 0;
let recordStartAudioTime = 0;
let activeModeLabel: "pattern" | "song" = "pattern";
let isTransitioning = false;

function clearAutoStopTimer(): void {
  if (autoStopTimer !== null) {
    clearTimeout(autoStopTimer);
    autoStopTimer = null;
  }
}

function createBoothClipId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `booth-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `booth-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Starts a transport-synced Minimal Booth recording:
 * 1. Prepares the mic stream first (with Clean Mic / Headphones DSP toggle) so permission
 *    or hardware spin-up does not burn through bar 1.
 * 2. Seeks transport to step 0 and starts playback while keeping AudioContext running.
 * 3. Captures startup latency (recordStartAudioTime - playbackStartAudioTime) and schedules
 *    an automatic cutoff at the exact end of the active pattern or song arrangement.
 */
export async function startBoothRecording(options?: {
  replaceClipId?: string | null;
}): Promise<void> {
  const store = useJamStore.getState();
  if (isTransitioning || store.boothRecording || store.boothProcessing) {
    return;
  }

  isTransitioning = true;
  pendingReplaceClipId = options?.replaceClipId ?? null;
  store.setBoothStatus("Requesting microphone...", null);

  try {
    // 1. Acquire mic before rolling transport so spin-up doesn't cause bar drift
    await recorder.prepare({ cleanMic: store.boothCleanMic });

    // 2. Ensure AudioContext stays running without recreating it
    const { audioCtx } = getAudioEngine();
    if (audioCtx.state !== "running") {
      await audioCtx.resume();
    }

    // 3. Compute exact recording boundary for the active mode & BPM
    const fresh = useJamStore.getState();
    const mode = (fresh.transport.playbackMode ?? fresh.transport.mode) === "song"
      ? "song"
      : "pattern";
    const activePattern =
      (fresh.transport.activePatternId
        ? fresh.patterns[fresh.transport.activePatternId]
        : undefined) ?? Object.values(fresh.patterns)[0];
    const songLengthBars =
      fresh.songClips.length > 0
        ? Math.max(...fresh.songClips.map((clip) => clip.startBar + clip.lengthBars))
        : 1;

    const targetDurationSec = computeBoothRecordingDurationSec({
      mode,
      bpm: fresh.transport.bpm,
      activePatternLengthSteps: activePattern?.lengthSteps ?? 16,
      songLengthBars,
    });

    activeModeLabel = mode;

    // 4. Reset transport cleanly to step 0 and start playback
    stopActiveBoothSources();
    if (fresh.transport.isPlaying) {
      stopTransportPlayback();
    }
    seekTransport(0);
    playbackStartAudioTime = await startTransportPlayback();

    // 5. Begin mic capture right as playback rolls & capture startup latency offset
    recorder.beginRecording();
    recordStartAudioTime = audioCtx.currentTime;

    useJamStore.getState().setBoothTargetDurationSec(targetDurationSec);
    useJamStore.getState().setBoothRecording(true);
    useJamStore
      .getState()
      .setBoothStatus(
        `Recording ${mode} from step 1 (${targetDurationSec.toFixed(2)}s + ${BOOTH_AUTO_STOP_GRACE_SEC.toFixed(1)}s buffer)...`,
        null,
      );

    // 6. Schedule automatic cutoff at targetDurationSec + 1.0s grace buffer
    // to absorb media/connection/flush latency without clipping the ending.
    clearAutoStopTimer();
    const autoStopDelayMs = computeBoothAutoStopDelayMs(
      targetDurationSec,
      BOOTH_AUTO_STOP_GRACE_SEC,
    );
    autoStopTimer = setTimeout(() => {
      autoStopTimer = null;
      void stopBoothRecording({ autoCutoff: true });
    }, autoStopDelayMs);
  } catch (err) {
    clearAutoStopTimer();
    recorder.abort();
    pendingReplaceClipId = null;
    useJamStore.getState().setBoothRecording(false);
    useJamStore.getState().setBoothTargetDurationSec(null);
    useJamStore
      .getState()
      .setBoothStatus(
        null,
        err instanceof Error ? err.message : "Failed to start microphone recording.",
      );
  } finally {
    isTransitioning = false;
  }
}

/**
 * Stops an active Minimal Booth recording (either via auto-cutoff at end boundary or
 * manual early stop), stops/resets transport playback, decodes the Blob into an AudioBuffer,
 * and stores the resulting BoothClip with startup latency trim compensation.
 */
export async function stopBoothRecording(options?: {
  autoCutoff?: boolean;
}): Promise<void> {
  const store = useJamStore.getState();
  if (isTransitioning || !store.boothRecording || store.boothProcessing) {
    return;
  }

  isTransitioning = true;
  clearAutoStopTimer();
  store.setBoothProcessing(true);
  store.setBoothStatus(
    options?.autoCutoff ? "End of pass reached — decoding take..." : "Decoding take...",
    null,
  );

  // Stop & reset transport playback cleanly
  stopTransportPlayback();

  try {
    const recordedBlob = await recorder.stop();
    useJamStore.getState().setBoothRecording(false);
    useJamStore.getState().setBoothTargetDurationSec(null);

    const { audioCtx } = getAudioEngine();
    if (audioCtx.state !== "running") {
      await audioCtx.resume();
    }

    const decodedBuffer = await decodeRecordedBlob(audioCtx, recordedBlob);

    const replaceId = pendingReplaceClipId;
    pendingReplaceClipId = null;
    if (replaceId) {
      useJamStore.getState().removeBoothClip(replaceId);
    }

    const trimStartSec = computeStartupTrimSec(
      playbackStartAudioTime,
      recordStartAudioTime,
      decodedBuffer.duration,
    );
    // Preserve full captured buffer (including the ~1s grace tail) so endings are never clipped
    // and the user can trim tail/lead-in cleanly in the Booth editor.
    const trimEndSec = decodedBuffer.duration;

    const nextIndex = useJamStore.getState().boothClips.length + 1;
    const clipId = createBoothClipId();
    registerBoothBuffer(clipId, decodedBuffer);

    const newClip: BoothClip = {
      id: clipId,
      name: `Vocal Take ${nextIndex}`,
      durationSec: decodedBuffer.duration,
      startBar: 0,
      startOffsetSec: 0,
      trimStartSec,
      trimEndSec,
      gain: 1,
      reverbSend: 0.15,
      reversed: false,
      playbackRate: 1,
      filterType: "none",
      filterFrequency: 2400,
    };

    useJamStore.getState().addBoothClip(newClip);
    const trimmedLen = Math.max(0, trimEndSec - trimStartSec);
    useJamStore
      .getState()
      .setBoothStatus(
        options?.autoCutoff
          ? `Captured ${newClip.name} (${trimmedLen.toFixed(2)}s, auto-stopped at ${activeModeLabel} end).`
          : `Captured ${newClip.name} (${trimmedLen.toFixed(2)}s).`,
        null,
      );
  } catch (err) {
    pendingReplaceClipId = null;
    useJamStore.getState().setBoothRecording(false);
    useJamStore.getState().setBoothTargetDurationSec(null);
    useJamStore
      .getState()
      .setBoothStatus(
        null,
        err instanceof Error ? err.message : "Failed to decode recorded take.",
      );
  } finally {
    useJamStore.getState().setBoothProcessing(false);
    isTransitioning = false;
  }
}

/**
 * Tears down any active recording session without saving (e.g. on room unmount).
 */
export function abortBoothRecording(): void {
  clearAutoStopTimer();
  recorder.abort();
  pendingReplaceClipId = null;
  isTransitioning = false;
  stopActiveBoothSources();
  const store = useJamStore.getState();
  if (store.boothRecording || store.boothProcessing || store.boothTargetDurationSec !== null) {
    store.setBoothRecording(false);
    store.setBoothProcessing(false);
    store.setBoothTargetDurationSec(null);
  }
}
