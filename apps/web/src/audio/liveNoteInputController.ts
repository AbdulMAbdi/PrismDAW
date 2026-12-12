import {
  clampPianoMidi,
  isPercussionChannel,
  isSampledInstrumentId,
  resolveChannelPatternVolume,
  resolvePatternChannels,
  roundStep,
} from "@prismdaw/shared";
import type { Channel, Pattern } from "@prismdaw/shared";
import {
  getAudioEngine,
  getContinuousPatternClock,
  markRecordedStepActivity,
  subscribeLoopWrap,
} from "./engineSingleton";
import {
  computeHeldNoteDurationSteps,
  MAX_AUTO_GROW_STEPS,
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
  pressTimeSec: number;
  bpmAtPress: number;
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
      const pressTimeSec =
        Number.isFinite(clock.audioTime) && clock.audioTime > 0
          ? clock.audioTime
          : performance.now() / 1000;

      if (isPercussionChannel(channel)) {
        const stepIndex = quantizePercussionStep(clock.continuousStep, clock.totalSteps);
        state.commitRecordedPercussionStep(pattern.id, channel.id, stepIndex, velocity);
        markRecordedStepActivity(pattern.id, stepIndex);
      } else {
        // In Grow mode below the 8-bar cap, allow an early downbeat near the end of a bar
        // to land on the next bar's beat 1 (auto-expanding) instead of wrapping to step 0.
        let totalSteps = clock.totalSteps;
        let startStep: number;
        const rawSnapped = roundStep(
          Math.round(clock.continuousStep / state.pianoRollSnapStep) * state.pianoRollSnapStep,
        );
        if (
          state.noteRecMode === "grow" &&
          rawSnapped >= totalSteps &&
          totalSteps < MAX_AUTO_GROW_STEPS
        ) {
          const expandedSteps = Math.min(MAX_AUTO_GROW_STEPS, totalSteps + 16);
          state.setPatternLength(pattern.id, expandedSteps);
          totalSteps = expandedSteps;
          startStep = Math.min(totalSteps - state.pianoRollSnapStep, rawSnapped);
        } else {
          startStep = quantizeStartStep(
            clock.continuousStep,
            state.pianoRollSnapStep,
            totalSteps,
          );
        }

        markRecordedStepActivity(pattern.id, startStep);
        this.pendingRecordings.set(midiNote, {
          patternId: pattern.id,
          channelId: channel.id,
          midi: midiNote,
          startStep,
          pressTimeSec,
          bpmAtPress: state.transport.bpm,
          snapStep: state.pianoRollSnapStep,
          velocity,
        });
      }
    }

    this.syncVisualState();
  }

  private commitPendingNote(pending: PendingRecordedNote, releaseTimeSec: number): void {
    const state = useJamStore.getState();
    const livePattern = state.patterns[pending.patternId];
    const liveTotalSteps = Math.max(16, livePattern?.lengthSteps ?? 16);

    const durationSteps = computeHeldNoteDurationSteps({
      pressTimeSec: pending.pressTimeSec,
      releaseTimeSec,
      bpm: state.transport.bpm || pending.bpmAtPress,
      startStep: pending.startStep,
      snapStep: pending.snapStep,
      totalSteps: liveTotalSteps,
    });

    markRecordedStepActivity(
      pending.patternId,
      pending.startStep + Math.max(0, durationSteps - 0.01),
    );

    state.commitRecordedPianoNote(pending.patternId, pending.channelId, {
      midi: pending.midi,
      startStep: pending.startStep,
      durationSteps,
      velocity: pending.velocity,
    });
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
      const releaseTimeSec =
        Number.isFinite(clock.audioTime) && clock.audioTime > 0
          ? clock.audioTime
          : performance.now() / 1000;
      this.commitPendingNote(pending, releaseTimeSec);
    }

    this.syncVisualState();
  }

  finalizePendingRecordings(): void {
    if (this.pendingRecordings.size === 0) return;
    const clock = getContinuousPatternClock();
    const releaseTimeSec =
      Number.isFinite(clock.audioTime) && clock.audioTime > 0
        ? clock.audioTime
        : performance.now() / 1000;
    const entries = Array.from(this.pendingRecordings.values());
    this.pendingRecordings.clear();

    for (const pending of entries) {
      this.commitPendingNote(pending, releaseTimeSec);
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
