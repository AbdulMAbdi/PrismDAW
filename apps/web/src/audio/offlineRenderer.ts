import {
  hasEnabledPrismBeatEffect,
  isSampledInstrumentId,
  PIANO_ROLL_MIN_STEP_SIZE,
  resolveChannelPatternVolume,
  resolvePatternChannels,
} from "@prismdaw/shared";
import type {
  BoothClip,
  Channel,
  Pattern,
  PianoNote,
  RoomSnapshot,
  WavExportOptions,
} from "@prismdaw/shared";

export interface OfflineBoothRenderInput {
  clips: BoothClip[];
  buffers: ReadonlyMap<string, AudioBuffer>;
}

export type OfflineRenderStatus = "loading-samples" | "rendering";

import { MixerEngine } from "./mixerEngine";
import { SampledInstrumentEngine } from "./sampledInstrumentEngine";
import { SynthEngine, midiToFrequency } from "./synthEngine";
import { encodePcmToWav } from "./wavEncoder";

const DEFAULT_TAIL_SECONDS = 2.5;
const PERCUSSION_CHANNELS = new Set(["kick", "snare", "hihat", "percussion"]);
const MELODIC_CHANNELS = new Set(["synth", "piano", "guitar", "bass", "melodic"]);

function secondsPerSixteenth(bpm: number): number {
  const safeBpm = Number.isFinite(bpm) ? Math.max(40, Math.min(240, bpm)) : 120;
  return 60 / safeBpm / 4;
}

function getAudibleChannelIds(channels: Record<string, Channel>): Set<string> {
  const channelList = Object.values(channels);
  const hasSolo = channelList.some((ch) => ch.solo);
  const audible = new Set<string>();

  for (const ch of channelList) {
    if (hasSolo ? ch.solo : !ch.muted) {
      audible.add(ch.id);
    }
  }
  return audible;
}

function schedulePercussion(
  engine: SynthEngine,
  channel: Channel,
  timeSec: number,
  velocity: number,
  channelVolume: number,
  reverbSend: number,
): void {
  const gain = Math.max(0, Math.min(1, velocity * channelVolume));
  if (gain <= 0) return;

  switch (channel.kind) {
    case "kick":
      engine.triggerKick(timeSec, gain, reverbSend);
      break;
    case "snare":
      engine.triggerSnare(timeSec, gain, reverbSend);
      break;
    case "hihat":
      engine.triggerHiHat(timeSec, gain, reverbSend);
      break;
    case "percussion":
      engine.triggerPercussion(channel.instrumentId ?? channel.id, timeSec, gain, reverbSend);
      break;
    default:
      break;
  }
}

function scheduleMelodicNote(
  engine: SynthEngine,
  channel: Channel,
  note: PianoNote,
  timeSec: number,
  stepDurationSec: number,
  channelVolume: number,
  reverbSend: number,
): void {
  const gain = Math.max(0, Math.min(1, note.velocity * channelVolume));
  if (gain <= 0) return;

  const baseDuration = Math.max(PIANO_ROLL_MIN_STEP_SIZE, note.durationSteps) * stepDurationSec;
  const freqHz = midiToFrequency(note.midi);

  switch (channel.kind) {
    case "synth":
      engine.triggerSynthNote(timeSec, freqHz, baseDuration, gain, reverbSend);
      break;
    case "piano":
      engine.triggerPiano(timeSec, freqHz, baseDuration * 1.15, gain, reverbSend);
      break;
    case "guitar":
      engine.triggerGuitar(timeSec, freqHz, baseDuration * 1.35, gain, reverbSend);
      break;
    case "bass":
      engine.triggerBass(
        channel.instrumentId ?? "sub-bass",
        timeSec,
        freqHz,
        baseDuration,
        gain,
        reverbSend,
      );
      break;
    case "melodic":
      engine.triggerMelodic(
        channel.instrumentId ?? channel.id,
        timeSec,
        freqHz,
        baseDuration,
        gain,
        reverbSend,
      );
      break;
    default:
      break;
  }
}

function schedulePatternStep(
  engine: SynthEngine,
  mixer: MixerEngine | null,
  sampled: SampledInstrumentEngine | null,
  offlineDestination: AudioNode,
  snapshot: RoomSnapshot,
  pattern: Pattern,
  localStep: number,
  timeSec: number,
  stepDurationSec: number,
): void {
  const patternChannels = resolvePatternChannels(pattern, snapshot.channels);
  const audibleChannels = getAudibleChannelIds(patternChannels);

  const runWithTarget = (insertTarget: AudioNode | null, fn: () => void) => {
    if (insertTarget && typeof engine.withTargetOutput === "function") {
      engine.withTargetOutput(insertTarget, fn);
    } else {
      fn();
    }
  };

  for (const [channelId, channel] of Object.entries(patternChannels)) {
    if (!audibleChannels.has(channelId)) continue;

    const channelVolume = resolveChannelPatternVolume(pattern, channel);
    const reverbSend = pattern.reverbByChannel?.[channelId] ?? 0;
    const instrumentId = channel.instrumentId ?? channel.id;
    const insertTarget =
      mixer && (channel.mixerTrack ?? 0) > 0 ? mixer.getInsertInput(channel.mixerTrack!) : null;
    const sampledDest = mixer ? mixer.getInsertInput(channel.mixerTrack ?? 0) : offlineDestination;

    if (PERCUSSION_CHANNELS.has(channel.kind)) {
      const step = pattern.stepsByChannel[channelId]?.[localStep];
      if (step?.active) {
        if (isSampledInstrumentId(instrumentId) && sampled) {
          sampled.triggerDrumHit(
            instrumentId,
            sampledDest,
            timeSec,
            Math.max(0, Math.min(1, step.velocity * channelVolume)),
            reverbSend,
          );
        } else {
          runWithTarget(insertTarget, () => {
            schedulePercussion(engine, channel, timeSec, step.velocity, channelVolume, reverbSend);
          });
        }
      }
      continue;
    }

    if (MELODIC_CHANNELS.has(channel.kind)) {
      const notes = pattern.notesByChannel[channelId] ?? [];
      for (const note of notes) {
        if (note.startStep >= localStep && note.startStep < localStep + 1) {
          const subStepOffsetSec = (note.startStep - localStep) * stepDurationSec;
          if (isSampledInstrumentId(instrumentId) && sampled) {
            const baseDuration =
              Math.max(PIANO_ROLL_MIN_STEP_SIZE, note.durationSteps) * stepDurationSec;
            sampled.triggerNote(
              instrumentId,
              sampledDest,
              timeSec + subStepOffsetSec,
              note.midi,
              baseDuration,
              Math.max(0, Math.min(1, note.velocity * channelVolume)),
              reverbSend,
            );
          } else {
            runWithTarget(insertTarget, () => {
              scheduleMelodicNote(
                engine,
                channel,
                note,
                timeSec + subStepOffsetSec,
                stepDurationSec,
                channelVolume,
                reverbSend,
              );
            });
          }
        }
      }
    }
  }
}

export async function renderProjectToWav(
  snapshot: RoomSnapshot,
  options: WavExportOptions,
  booth?: OfflineBoothRenderInput,
  onStatusChange?: (status: OfflineRenderStatus) => void,
): Promise<Blob> {
  if (typeof OfflineAudioContext === "undefined") {
    throw new Error("OfflineAudioContext is not available in this environment.");
  }

  const sampleRate = Math.round(options.sampleRate);
  const stepDurationSec = secondsPerSixteenth(snapshot.transport.bpm);

  // 1. Determine total steps based on export scope
  let totalSteps = 16;
  let activePattern: Pattern | undefined;

  if (options.scope === "pattern") {
    const targetPatternId = snapshot.transport.activePatternId;
    activePattern =
      (targetPatternId ? snapshot.patterns[targetPatternId] : undefined) ??
      Object.values(snapshot.patterns)[0];
    totalSteps = Math.max(16, activePattern?.lengthSteps ?? 16);
  } else {
    const maxEndBar = snapshot.songClips.reduce(
      (max, clip) => Math.max(max, clip.startBar + clip.lengthBars),
      0,
    );
    totalSteps = Math.max(1, maxEndBar) * 16;
  }

  // 2. Allocate OfflineAudioContext with reverb/release tail and MixerEngine
  const totalDurationSec = totalSteps * stepDurationSec + DEFAULT_TAIL_SECONDS;
  const totalFrames = Math.ceil(totalDurationSec * sampleRate);
  const offlineCtx = new OfflineAudioContext(2, totalFrames, sampleRate);
  const mixer =
    typeof offlineCtx.createGain === "function"
      ? new MixerEngine(offlineCtx, {
          enableMeters: false,
          offlineDurationSec: totalDurationSec,
        })
      : null;
  if (mixer) {
    if (hasEnabledPrismBeatEffect(snapshot.mixer)) {
      await mixer.ensurePrismBeatWorklet();
    }
    mixer.applyState(snapshot.mixer, snapshot.transport.bpm);
    mixer.setTransportState(true, true);
  }
  const engine = new SynthEngine(offlineCtx, mixer?.getInsertInput(0));

  // 2b. Preload any sampled (smplr) instruments referenced in the exported patterns
  const patternsToScan: Pattern[] = [];
  if (options.scope === "pattern") {
    if (activePattern) patternsToScan.push(activePattern);
  } else {
    const usedIds = new Set(
      snapshot.songClips
        .filter((clip) => clip.kind !== "booth" && Boolean(clip.patternId))
        .map((clip) => clip.patternId!),
    );
    for (const pid of usedIds) {
      const pat = snapshot.patterns[pid];
      if (pat) patternsToScan.push(pat);
    }
  }

  const sampledRoutes = new Map<string, { instrumentId: string; destination: AudioNode }>();
  for (const pat of patternsToScan) {
    const patternChannels = resolvePatternChannels(pat, snapshot.channels);
    const audibleIds = getAudibleChannelIds(patternChannels);
    for (const [channelId, ch] of Object.entries(patternChannels)) {
      if (!audibleIds.has(channelId)) continue;
      const instrumentId = ch.instrumentId ?? ch.id;
      if (!isSampledInstrumentId(instrumentId)) continue;
      const track = ch.mixerTrack ?? 0;
      const key = `${instrumentId}:${track}`;
      if (!sampledRoutes.has(key)) {
        sampledRoutes.set(key, {
          instrumentId,
          destination: mixer ? mixer.getInsertInput(track) : offlineCtx.destination,
        });
      }
    }
  }

  let offlineSampled: SampledInstrumentEngine | null = null;
  if (sampledRoutes.size > 0 && typeof offlineCtx.createGain === "function") {
    onStatusChange?.("loading-samples");
    offlineSampled = new SampledInstrumentEngine(offlineCtx, {
      reverbConvolver: engine.reverbConvolver,
    });
    await Promise.all(
      Array.from(sampledRoutes.values()).map((route) =>
        offlineSampled!.preload(route.instrumentId, route.destination),
      ),
    );
  }

  onStatusChange?.("rendering");

  try {
    // 3. Schedule all events onto the offline audio clock
    if (options.scope === "pattern") {
      if (activePattern) {
        for (let step = 0; step < totalSteps; step += 1) {
          schedulePatternStep(
            engine,
            mixer,
            offlineSampled,
            offlineCtx.destination,
            snapshot,
            activePattern,
            step,
            step * stepDurationSec,
            stepDurationSec,
          );
        }
      }
    } else {
      for (let step = 0; step < totalSteps; step += 1) {
        const currentBar = Math.floor(step / 16);
        const timeSec = step * stepDurationSec;

        for (const clip of snapshot.songClips) {
          if (clip.kind === "booth" || !clip.patternId) {
            continue;
          }
          if (currentBar < clip.startBar || currentBar >= clip.startBar + clip.lengthBars) {
            continue;
          }
          const pattern = snapshot.patterns[clip.patternId];
          if (!pattern) continue;

          const patternLen = Math.max(16, pattern.lengthSteps || 16);
          const offsetSteps = step - clip.startBar * 16;
          const localStep = ((offsetSteps % patternLen) + patternLen) % patternLen;

          schedulePatternStep(
            engine,
            mixer,
            offlineSampled,
            offlineCtx.destination,
            snapshot,
            pattern,
            localStep,
            timeSec,
            stepDurationSec,
          );
        }
      }
    }

    // 3b. Schedule ONLY SongGrid-placed Minimal Booth clips in Song export mode
    // (unplaced Booth takes stay strictly in the Booth editor without sounding in the song or export).
    if (options.scope === "song" && booth && booth.clips.length > 0) {
      const barDurationSec = 16 * stepDurationSec;
      const boothClipById = new Map(booth.clips.map((c) => [c.id, c]));

      for (const songClip of snapshot.songClips) {
        if (songClip.kind !== "booth" || !songClip.boothClipId) continue;
        if (songClip.startBar * 16 >= totalSteps) continue;

        const boothClip = boothClipById.get(songClip.boothClipId);
        if (!boothClip) continue;

        const buffer = booth.buffers.get(boothClip.id);
        if (!buffer) continue;

        const startSec = songClip.startBar * barDurationSec + Math.max(0, boothClip.startOffsetSec);
        engine.triggerBoothClip(buffer, boothClip, startSec);
      }
    }

    // 4. Render faster-than-real-time and encode to PCM WAV
    const renderedBuffer = await offlineCtx.startRendering();
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < renderedBuffer.numberOfChannels; ch += 1) {
      channels.push(renderedBuffer.getChannelData(ch));
    }

    const wavBytes = encodePcmToWav(channels, sampleRate, options.bitDepth);
    return new Blob([wavBytes.slice().buffer], { type: "audio/wav" });
  } finally {
    offlineSampled?.disposeAll();
  }
}