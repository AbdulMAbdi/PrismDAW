/**
 * v1.5 Minimal Booth — Mic-only capture, AudioBuffer decoding/reversal,
 * duration/latency helpers, and runtime AudioBuffer registry
 * (kept outside serialized Zustand/DB state).
 */

import type { BoothClip } from "@prismdaw/shared";
import { secondsPerSixteenth } from "./scheduler";

export interface BoothCaptureOptions {
  /**
   * When true (Headphones / Clean Mic mode), disables browser voice-call DSP
   * (echoCancellation, noiseSuppression, autoGainControl) to avoid Bluetooth HFP
   * degradation and extra capture latency while monitoring over headphones.
   */
  cleanMic?: boolean;
}

export function buildBoothAudioConstraints(
  options?: BoothCaptureOptions,
): MediaTrackConstraints {
  const cleanMic = options?.cleanMic ?? true;
  if (cleanMic) {
    return {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    };
  }
  return {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
}

export const BOOTH_AUTO_STOP_GRACE_SEC = 1.0;

export function computeBoothRecordingDurationSec(params: {
  mode: "pattern" | "song";
  bpm: number;
  activePatternLengthSteps?: number;
  songLengthBars?: number;
}): number {
  const stepSec = secondsPerSixteenth(params.bpm);
  if (params.mode === "song") {
    const bars = Math.max(1, Math.floor(params.songLengthBars ?? 1));
    return bars * 16 * stepSec;
  }
  const steps = Math.max(1, Math.floor(params.activePatternLengthSteps ?? 16));
  return steps * stepSec;
}

/**
 * Computes the MediaRecorder auto-stop delay in milliseconds, adding a grace buffer
 * (default +1.0s) past the exact musical span to account for media/connection/flush latency.
 */
export function computeBoothAutoStopDelayMs(
  targetDurationSec: number,
  graceSec: number = BOOTH_AUTO_STOP_GRACE_SEC,
): number {
  const safeTarget = Number.isFinite(targetDurationSec) ? Math.max(0, targetDurationSec) : 0;
  const safeGrace = Number.isFinite(graceSec) ? Math.max(0, graceSec) : 0;
  return Math.max(50, Math.ceil((safeTarget + safeGrace) * 1000));
}

/**
 * Computes the wall-clock audible duration (in seconds) of a BoothClip after applying
 * trim bounds and playbackRate.
 */
export function computeBoothAudibleDurationSec(
  clip: Pick<BoothClip, "durationSec" | "trimStartSec" | "trimEndSec" | "playbackRate">,
): number {
  const safeDuration = Number.isFinite(clip.durationSec) ? Math.max(0, clip.durationSec) : 0;
  const trimStart = Math.max(
    0,
    Math.min(safeDuration, Number.isFinite(clip.trimStartSec) ? clip.trimStartSec : 0),
  );
  const trimEnd = Math.max(
    trimStart,
    Math.min(safeDuration, Number.isFinite(clip.trimEndSec) ? clip.trimEndSec : safeDuration),
  );
  const trimmedBufferSec = Math.max(0, trimEnd - trimStart);
  const safeRate = Number.isFinite(clip.playbackRate)
    ? Math.max(0.5, Math.min(1.5, clip.playbackRate))
    : 1;
  return trimmedBufferSec / safeRate;
}

export function computeStartupTrimSec(
  playbackStartAudioTime: number,
  recordStartAudioTime: number,
  bufferDurationSec: number,
): number {
  if (
    !Number.isFinite(playbackStartAudioTime) ||
    !Number.isFinite(recordStartAudioTime) ||
    !Number.isFinite(bufferDurationSec) ||
    bufferDurationSec <= 0.05
  ) {
    return 0;
  }
  const rawOffset = Math.max(0, recordStartAudioTime - playbackStartAudioTime);
  const maxTrim = Math.max(0, bufferDurationSec - 0.05);
  return Math.min(rawOffset, maxTrim);
}

const boothBufferRegistry = new Map<string, AudioBuffer>();

export function registerBoothBuffer(clipId: string, buffer: AudioBuffer): void {
  boothBufferRegistry.set(clipId, buffer);
}

export function getBoothBuffer(clipId: string): AudioBuffer | undefined {
  return boothBufferRegistry.get(clipId);
}

export function deleteBoothBuffer(clipId: string): void {
  boothBufferRegistry.delete(clipId);
}

export function clearBoothBuffers(): void {
  boothBufferRegistry.clear();
}

export function getAllBoothBuffers(): ReadonlyMap<string, AudioBuffer> {
  return boothBufferRegistry;
}

/**
 * Pure helper that returns a new AudioBuffer with every channel reversed sample-by-sample.
 */
export function reverseAudioBuffer(ctx: BaseAudioContext, source: AudioBuffer): AudioBuffer {
  const reversed = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch += 1) {
    const srcData = source.getChannelData(ch);
    const dstData = reversed.getChannelData(ch);
    const lastIdx = srcData.length - 1;
    for (let i = 0; i < srcData.length; i += 1) {
      dstData[i] = srcData[lastIdx - i] ?? 0;
    }
  }
  return reversed;
}

/**
 * Decodes a recorded audio Blob into an AudioBuffer on the supplied BaseAudioContext.
 */
export async function decodeRecordedBlob(
  ctx: BaseAudioContext,
  blob: Blob,
): Promise<AudioBuffer> {
  if (!blob || blob.size === 0) {
    throw new Error("Recording was empty. Check your microphone input and try again.");
  }

  const arrayBuffer = await blob.arrayBuffer();
  try {
    return await ctx.decodeAudioData(arrayBuffer.slice(0));
  } catch {
    throw new Error("Unable to decode recorded audio. Please try recording again.");
  }
}

function selectSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined;
  }
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

function formatMicError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
      return "Microphone permission was denied. Allow mic access in your browser settings.";
    }
    if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
      return "No microphone was found. Connect a mic and try again.";
    }
    if (err.name === "NotReadableError") {
      return "Microphone is busy or unavailable in another application.";
    }
  }
  return err instanceof Error ? err.message : "Failed to access microphone.";
}

/**
 * Lightweight mic-only MediaRecorder wrapper with guaranteed track & resource teardown.
 */
export class BoothRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private mimeType: string | undefined = undefined;
  private chunks: Blob[] = [];
  private stopResolver: ((blob: Blob) => void) | null = null;
  private stopRejecter: ((err: Error) => void) | null = null;

  isRecording(): boolean {
    return this.recorder !== null && this.recorder.state === "recording";
  }

  /**
   * Acquires the microphone stream and prepares MediaRecorder before playback starts,
   * preventing permission dialogs or hardware spin-up from drifting past bar 1.
   */
  async prepare(options?: BoothCaptureOptions): Promise<void> {
    if (this.isRecording()) return;
    this.teardown();

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      throw new Error("Microphone recording is not supported in this browser.");
    }

    if (typeof MediaRecorder === "undefined") {
      throw new Error("MediaRecorder is not supported in this browser.");
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: buildBoothAudioConstraints(options),
        video: false,
      });
    } catch (err) {
      throw new Error(formatMicError(err));
    }

    try {
      const mimeType = selectSupportedMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      this.stream = stream;
      this.recorder = recorder;
      this.mimeType = mimeType;
      this.chunks = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          this.chunks.push(event.data);
        }
      };

      recorder.onerror = () => {
        const rejecter = this.stopRejecter;
        this.teardown();
        rejecter?.(new Error("Recording stopped unexpectedly due to a browser media error."));
      };

      recorder.onstop = () => {
        const recordedType = recorder.mimeType || this.mimeType || "audio/webm";
        const blob = new Blob(this.chunks, { type: recordedType });
        const resolver = this.stopResolver;
        const rejecter = this.stopRejecter;
        this.teardown();

        if (blob.size === 0) {
          rejecter?.(new Error("No audio was captured. Speak into your mic and try again."));
        } else {
          resolver?.(blob);
        }
      };
    } catch (err) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      this.teardown();
      throw new Error(formatMicError(err));
    }
  }

  /**
   * Starts capturing from an already-prepared MediaRecorder.
   */
  beginRecording(): void {
    const recorder = this.recorder;
    if (!recorder || recorder.state !== "inactive") {
      throw new Error("Microphone recorder is not ready.");
    }
    try {
      recorder.start();
    } catch (err) {
      this.teardown();
      throw new Error(formatMicError(err));
    }
  }

  async start(options?: BoothCaptureOptions): Promise<void> {
    await this.prepare(options);
    this.beginRecording();
  }

  async stop(): Promise<Blob> {
    const recorder = this.recorder;
    if (!recorder || recorder.state === "inactive") {
      this.teardown();
      throw new Error("No active recording to stop.");
    }

    return new Promise<Blob>((resolve, reject) => {
      this.stopResolver = resolve;
      this.stopRejecter = reject;
      try {
        recorder.stop();
      } catch (err) {
        this.teardown();
        reject(new Error(formatMicError(err)));
      }
    });
  }

  abort(): void {
    const recorder = this.recorder;
    this.stopResolver = null;
    this.stopRejecter = null;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.onstop = null;
        recorder.onerror = null;
        recorder.stop();
      } catch {
        // Ignore stop errors during abort
      }
    }
    this.teardown();
  }

  private teardown(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.recorder) {
      this.recorder.ondataavailable = null;
      this.recorder.onstop = null;
      this.recorder.onerror = null;
      this.recorder = null;
    }
    this.chunks = [];
    this.stopResolver = null;
    this.stopRejecter = null;
  }
}
