import {
  clampPianoMidi,
  isPercussionChannel,
  isSampledInstrumentId,
  resolveChannelPatternVolume,
  resolvePatternChannels,
} from "@prismdaw/shared";
import type { Channel, Pattern } from "@prismdaw/shared";
import {
  getAudioEngine,
  getContinuousPatternClock,
  subscribeLoopWrap,
} from "./engineSingleton";
import {
  quantizeNoteDuration,
  quantizePercussionStep,
  quantizeStartStep,
} from "./liveInputUtils";
import { MidiInputManager } from "./midiInputManager";
import { midiToFrequency } from "./synthEngine";
import { useJamStore } from "@/store/useJamStore";

interface ActiveLiveVoice {
  release: () => void;
}

interface PendingRecordedNote {
  patternId: string;
  channelId: string;
  midi: number;
  startStep: number;
  startTimeSec: number;
  stepDurationSec: number;
  totalSteps: number;
  snapStep: number;
  velocity: number;
}

class LiveNoteInputController {
  private readonly activeVoices = new Map<number, ActiveLiveVoice>();
  private readonly pendingRecordings = new Map<number, PendingRecordedNote>();
  private readonly midiManager: MidiInputManager;
  private initialized = false;

  constructor() {
    this.midiManager = new MidiInputManager({
      onNoteOn: (midiNote, velocity) => {
        void this.noteOn(midiNote, velocity);
      },
      onNoteOff: (midiNote) => {
        this.noteOff(midiNote);
      },
    });
  }

  private ensureSubscriptions(): void {
    if (this.initialized) return;
    this.initialized = true;

    subscribeLoopWrap(() => {
      this.finalizePendingRecordings();
    });

    // Release stuck voices if user switches active live channel
    let prevChannelId = useJamStore.getState().selectedLiveChannelId;
    useJamStore.subscribe((next) => {
      if (next.selectedLiveChannelId !== prevChannelId) {
        prevChannelId = next.selectedLiveChannelId;
        this.allNotesOff();
      }
    });
  }

  getMidiManager(): MidiInputManager {
    this.ensureSubscriptions();
    return this.midiManager;
  }

  private resolveTargetChannel(): { pattern: Pattern; channel: Channel } | null {
    const state = useJamStore.getState();
    const activePattern = state.transport.activePatternId
      ? state.patterns[state.transport.activePatternId]
      : undefined;
    if (!activePattern) return null;

    const patternChannels = resolvePatternChannels(activePattern, state.channels);
    const channel =
      patternChannels[state.selectedLiveChannelId] ??
      patternChannels[state.selectedPianoChannelId] ??
      Object.values(patternChannels)[0];
    if (!channel) return null;

    return { pattern: activePattern, channel };
  }

  private syncVisualState(): void {
    const heldNotes = Array.from(this.activeVoices.keys());
    const inProgress = Array.from(this.pendingRecordings.values()).map((rec) => ({
      midi: rec.midi,
      startStep: rec.startStep,
      velocity: rec.velocity,
    }));
    useJamStore.getState().setLiveVisualState(heldNotes, inProgress);
  }

  async noteOn(rawMidiNote: number, rawVelocity = 0.85): Promise<void> {
    this.ensureSubscriptions();
    const target = this.resolveTargetChannel();
    if (!target) return;

    const { pattern, channel } = target;
    const midiNote = clampPianoMidi(rawMidiNote);
    const velocity = Math.max(0.05, Math.min(1, Number.isFinite(rawVelocity) ? rawVelocity : 0.85));

    const { audioCtx, synth, mixer, sampled } = getAudioEngine();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const vol = resolveChannelPatternVolume(pattern, channel);
    const rev = pattern.reverbByChannel?.[channel.id] ?? 0;
    const instrumentId = channel.instrumentId ?? channel.id;
    const effectiveVel = Math.max(0.05, Math.min(1, velocity * vol));

    // 1. Live Auditioning routed through the channel's assigned MixerEngine insert
    if (isPercussionChannel(channel)) {
      if (isSampledInstrumentId(instrumentId)) {
        const dest = mixer.getInsertInput(channel.mixerTrack ?? 0);
        if (sampled.getStatus(instrumentId) === "ready") {
          sampled.triggerDrumHit(instrumentId, dest, now, effectiveVel, rev);
        } else {
          void sampled.preload(instrumentId, dest).then((ok) => {
            if (ok) sampled.triggerDrumHit(instrumentId, dest, audioCtx.currentTime, effectiveVel, rev);
          });
        }
      } else {
        const insertTarget =
          (channel.mixerTrack ?? 0) > 0 ? mixer.getInsertInput(channel.mixerTrack!) : null;
        synth.withTargetOutput(insertTarget, () => {
          if (channel.kind === "kick") synth.triggerKick(now, effectiveVel, rev);
          else if (channel.kind === "snare") synth.triggerSnare(now, effectiveVel, rev);
          else if (channel.kind === "hihat") synth.triggerHiHat(now, effectiveVel, rev);
          else synth.triggerPercussion(instrumentId, now, effectiveVel, rev);
        });
      }
    } else {
      // Release any previous held voice on the same MIDI pitch before re-triggering
      const existingVoice = this.activeVoices.get(midiNote);
      if (existingVoice) {
        existingVoice.release();
        this.activeVoices.delete(midiNote);
      }

      if (isSampledInstrumentId(instrumentId)) {
        const dest = mixer.getInsertInput(channel.mixerTrack ?? 0);
        const handle = sampled.startLiveNote(instrumentId, dest, now, midiNote, effectiveVel, rev);
        if (handle) {
          this.activeVoices.set(midiNote, handle);
        } else {
          // Sample not cached yet — preload in background
          void sampled.preload(instrumentId, dest);
        }
      } else {
        const insertTarget =
          (channel.mixerTrack ?? 0) > 0 ? mixer.getInsertInput(channel.mixerTrack!) : null;
        let voiceHandle: ActiveLiveVoice | null = null;
        synth.withTargetOutput(insertTarget, () => {
          voiceHandle = synth.startLiveMelodicVoice({
            kind: channel.kind,
            instrumentId,
            freqHz: midiToFrequency(midiNote),
            velocity: effectiveVel,
            reverbSend: rev,
          });
        });
        if (voiceHandle) {
          this.activeVoices.set(midiNote, voiceHandle);
        }
      }
    }

    // 2. Live Quantized Recording (only when Note Rec is armed and Pattern playback is running)
    const state = useJamStore.getState();
    const mode = state.transport.playbackMode ?? state.transport.mode;
    const clock = getContinuousPatternClock();

    if (state.isNoteRecArmed && mode === "pattern" && clock.isPlaying && !clock.isCountingIn) {
      if (isPercussionChannel(channel)) {
        const stepIndex = quantizePercussionStep(clock.continuousStep, clock.totalSteps);
        state.commitRecordedPercussionStep(pattern.id, channel.id, stepIndex, velocity);
      } else {
        const startStep = quantizeStartStep(
          clock.continuousStep,
          state.pianoRollSnapStep,
          clock.totalSteps,
        );
        this.pendingRecordings.set(midiNote, {
          patternId: pattern.id,
          channelId: channel.id,
          midi: midiNote,
          startStep,
          startTimeSec: clock.audioTime,
          stepDurationSec: clock.stepDurationSec,
          totalSteps: clock.totalSteps,
          snapStep: state.pianoRollSnapStep,
          velocity,
        });
      }
    }

    this.syncVisualState();
  }

  noteOff(rawMidiNote: number): void {
    const midiNote = clampPianoMidi(rawMidiNote);
    const voice = this.activeVoices.get(midiNote);
    if (voice) {
      voice.release();
      this.activeVoices.delete(midiNote);
    }

    const pending = this.pendingRecordings.get(midiNote);
    if (pending) {
      this.pendingRecordings.delete(midiNote);
      const clock = getContinuousPatternClock();
      const elapsedSec = Math.max(0, clock.audioTime - pending.startTimeSec);
      const elapsedSteps = elapsedSec / Math.max(0.01, pending.stepDurationSec);
      const durationSteps = quantizeNoteDuration(
        pending.startStep,
        elapsedSteps,
        pending.snapStep,
        pending.totalSteps,
      );

      useJamStore.getState().commitRecordedPianoNote(pending.patternId, pending.channelId, {
        midi: pending.midi,
        startStep: pending.startStep,
        durationSteps,
        velocity: pending.velocity,
      });
    }

    this.syncVisualState();
  }

  finalizePendingRecordings(): void {
    if (this.pendingRecordings.size === 0) return;
    const clock = getContinuousPatternClock();
    const entries = Array.from(this.pendingRecordings.values());
    this.pendingRecordings.clear();

    for (const pending of entries) {
      const elapsedSec = Math.max(0, clock.audioTime - pending.startTimeSec);
      const elapsedSteps = elapsedSec / Math.max(0.01, pending.stepDurationSec);
      const durationSteps = quantizeNoteDuration(
        pending.startStep,
        elapsedSteps,
        pending.snapStep,
        pending.totalSteps,
      );
      useJamStore.getState().commitRecordedPianoNote(pending.patternId, pending.channelId, {
        midi: pending.midi,
        startStep: pending.startStep,
        durationSteps,
        velocity: pending.velocity,
      });
    }

    this.syncVisualState();
  }

  allNotesOff(): void {
    for (const voice of this.activeVoices.values()) {
      voice.release();
    }
    this.activeVoices.clear();
    this.finalizePendingRecordings();
    this.syncVisualState();
  }
}

let singletonController: LiveNoteInputController | null = null;

export function getLiveNoteInputController(): LiveNoteInputController {
  if (!singletonController) {
    singletonController = new LiveNoteInputController();
  }
  return singletonController;
}
