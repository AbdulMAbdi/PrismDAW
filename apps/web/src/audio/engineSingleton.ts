import {
    isMelodicChannel,
    isPercussionChannel,
    resolveChannelPatternVolume,
} from "@prismdaw/shared";
import type { AudioFrequencyBands, Channel, Pattern } from "@prismdaw/shared";
import { AudioAnalyser } from "./analyser";
import { SynthEngine, midiToFrequency } from "./synthEngine";
import {
    LookaheadScheduler,
    secondsPerSixteenth,
    type ScheduledStepEvent,
} from "./scheduler";
import { useJamStore } from "@/store/useJamStore";

let audioCtx: AudioContext | null = null;
let synth: SynthEngine | null = null;
let scheduler: LookaheadScheduler | null = null;
let audioAnalyser: AudioAnalyser | null = null;
let songStepCounter = 0;

// Queue of scheduled steps waiting for AudioContext.currentTime to catch up
const visualQueue: ScheduledStepEvent[] = [];

const SILENT_BANDS: Readonly<AudioFrequencyBands> = Object.freeze({
    bass: 0,
    mid: 0,
    treble: 0,
});

let rafId: number | null = null;

function resetSongPlayback() {
    songStepCounter = 0;
}

function schedulePatternAtStep(
    synthEngine: SynthEngine,
    pattern: Pattern,
    channels: Record<string, Channel>,
    stepInPattern: number,
    eventTime: number,
    stepDurationSec: number,
): void {
    const allChannels = Object.values(channels);
    const anySoloed = allChannels.some((ch) => ch.solo);

    const isChannelAudible = (ch: Channel): boolean => {
        if (ch.muted) return false;
        if (anySoloed) return ch.solo;
        return true;
    };

    // 1. Percussion step-sequencer channels (kick, snare, hihat, percussion)
    for (const channel of allChannels) {
        if (!isChannelAudible(channel)) continue;
        if (!isPercussionChannel(channel)) {
            continue;
        }

        const steps = pattern.stepsByChannel[channel.id];
        const step = steps?.[stepInPattern];
        if (!step?.active) continue;

        const jitterSec = Math.random() * 0.006;
        const playTime = eventTime + jitterSec;
        const channelVolume = resolveChannelPatternVolume(pattern, channel);
        const velocity = step.velocity * channelVolume;
        const reverbSend = pattern.reverbByChannel?.[channel.id] ?? 0;

        if (channel.kind === "kick") {
            synthEngine.triggerKick(playTime, velocity, reverbSend);
        } else if (channel.kind === "snare") {
            synthEngine.triggerSnare(playTime, velocity, reverbSend);
        } else if (channel.kind === "hihat") {
            synthEngine.triggerHiHat(playTime, velocity, reverbSend);
        } else if (channel.kind === "percussion") {
            synthEngine.triggerPercussion(
                channel.instrumentId ?? channel.id,
                playTime,
                velocity,
                reverbSend,
            );
        }
    }

    // 2. Melodic Piano Roll notes starting at stepInPattern (piano, guitar, synth, bass)
    for (const channel of allChannels) {
        if (!isChannelAudible(channel)) continue;
        if (!isMelodicChannel(channel)) {
            continue;
        }

        const notes = pattern.notesByChannel[channel.id] ?? [];
        const channelVolume = resolveChannelPatternVolume(pattern, channel);
        const reverbSend = pattern.reverbByChannel?.[channel.id] ?? 0;

        for (const note of notes) {
            if (note.startStep !== stepInPattern) continue;

            const freqHz = midiToFrequency(note.midi);
            const sustainMultiplier =
                channel.kind === "guitar"
                    ? 1.35
                    : channel.kind === "piano"
                        ? 1.15
                        : 1.0;

            const jitterSec = Math.random() * 0.006;
            const playTime = eventTime + jitterSec;
            const durationSec = note.durationSteps * stepDurationSec * sustainMultiplier;

            if (channel.kind === "piano") {
                synthEngine.triggerPiano(
                    playTime,
                    freqHz,
                    durationSec,
                    note.velocity * channelVolume,
                    reverbSend,
                );
            } else if (channel.kind === "guitar") {
                synthEngine.triggerGuitar(
                    playTime,
                    freqHz,
                    durationSec,
                    note.velocity * channelVolume,
                    reverbSend,
                );
            } else if (channel.kind === "bass") {
                synthEngine.triggerBass(
                    channel.instrumentId ?? "sub-bass",
                    playTime,
                    freqHz,
                    durationSec,
                    note.velocity * channelVolume,
                    reverbSend,
                );
            } else if (channel.kind === "melodic") {
                synthEngine.triggerMelodic(
                    channel.instrumentId ?? channel.id,
                    playTime,
                    freqHz,
                    durationSec,
                    note.velocity * channelVolume,
                    reverbSend,
                );
            } else if (channel.kind === "synth") {
                synthEngine.triggerSynthNote(
                    playTime,
                    freqHz,
                    durationSec,
                    note.velocity * channelVolume,
                    reverbSend,
                );
            }
        }
    }
}

function startVisualSyncLoop(): void {
    if (rafId !== null) return;

    const updatePlayhead = () => {
        if (audioCtx) {
            let nextEvent = visualQueue[0];
            while (nextEvent && nextEvent.time <= audioCtx.currentTime) {
                visualQueue.shift();
                useJamStore.getState().setCurrentStep(nextEvent.step);
                nextEvent = visualQueue[0];
            }
        }
        rafId = requestAnimationFrame(updatePlayhead);
    };

    rafId = requestAnimationFrame(updatePlayhead);
}

function stopVisualSyncLoop(): void {
    if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
    }
    visualQueue.length = 0;
}

export function getAudioAnalyser(): AudioAnalyser | null {
    return audioAnalyser;
}

export function readAudioFrequencyBands(): AudioFrequencyBands {
    if (!audioAnalyser) {
        return SILENT_BANDS;
    }
    return audioAnalyser.getBands();
}

export function getAudioEngine(): {
    audioCtx: AudioContext;
    synth: SynthEngine;
    scheduler: LookaheadScheduler;
    analyser: AudioAnalyser;
} {
    if (typeof window === "undefined") {
        throw new Error("Audio engine can only be initialized in the browser");
    }

    if (!audioCtx || !synth || !scheduler || !audioAnalyser) {
        const ctx = new AudioContext();
        const engine = new SynthEngine(ctx);
        const analyser = new AudioAnalyser();
        analyser.attachAnalyser(engine.analyser);

        const loop = new LookaheadScheduler(
            ctx,
            (event) => {
                const { transport, patterns, songClips, channels } = useJamStore.getState();
                if (!transport.isPlaying) return;

                const stepDurationSec = secondsPerSixteenth(transport.bpm);
                const mode = transport.playbackMode ?? transport.mode;

                if (mode === "song") {
                    const songLengthBars =
                        songClips.length > 0
                            ? Math.max(...songClips.map((clip) => clip.startBar + clip.lengthBars))
                            : 1;
                    const totalSongSteps = songLengthBars * 16;

                    if (!transport.loopEnabled && songStepCounter >= totalSongSteps) {
                        loop.stop();
                        stopVisualSyncLoop();
                        resetSongPlayback();
                        useJamStore.getState().stopTransport();
                        return;
                    }

                    const effectiveStep = transport.loopEnabled
                        ? songStepCounter % totalSongSteps
                        : songStepCounter;
                    const effectiveBar = Math.floor(effectiveStep / 16);

                    if (effectiveStep % 16 === 0 || transport.songBar !== effectiveBar) {
                        useJamStore.getState().setSongBar(effectiveBar);
                    }

                    const activeClips = songClips.filter(
                        (clip) =>
                            effectiveBar >= clip.startBar &&
                            effectiveBar < clip.startBar + clip.lengthBars,
                    );

                    for (const clip of activeClips) {
                        const pattern = patterns[clip.patternId];
                        if (!pattern) continue;

                        const patternLen = Math.max(1, pattern.lengthSteps);
                        const clipStepOffset = effectiveStep - clip.startBar * 16;
                        const localStep = ((clipStepOffset % patternLen) + patternLen) % patternLen;

                        schedulePatternAtStep(
                            engine,
                            pattern,
                            channels,
                            localStep,
                            event.time,
                            stepDurationSec,
                        );
                    }

                    // Queue visual playhead once per step (even across empty bars)
                    visualQueue.push({
                        time: event.time,
                        step: effectiveStep,
                    });

                    songStepCounter += 1;
                } else {
                    songStepCounter = 0;
                    if (transport.songBar !== 0) {
                        useJamStore.getState().setSongBar(0);
                    }
                    const activePattern = transport.activePatternId
                        ? patterns[transport.activePatternId]
                        : undefined;
                    if (!activePattern) return;

                    const patternLen = Math.max(1, activePattern.lengthSteps);
                    const stepInPattern = event.step % patternLen;

                    schedulePatternAtStep(
                        engine,
                        activePattern,
                        channels,
                        stepInPattern,
                        event.time,
                        stepDurationSec,
                    );

                    visualQueue.push({
                        time: event.time,
                        step: stepInPattern,
                    });
                }
            },
            () => useJamStore.getState().transport.bpm,
            () => {
                const { transport, patterns } = useJamStore.getState();
                const mode = transport.playbackMode ?? transport.mode;
                if (mode === "song") return 16;
                const activePattern = transport.activePatternId
                    ? patterns[transport.activePatternId]
                    : undefined;
                return Math.max(1, activePattern?.lengthSteps ?? 16);
            },
        );

        audioCtx = ctx;
        synth = engine;
        scheduler = loop;
        audioAnalyser = analyser;
    }

    return { audioCtx, synth, scheduler, analyser: audioAnalyser };
}

export async function toggleTransportPlayback(): Promise<void> {
    const { audioCtx: ctx, scheduler: loop } = getAudioEngine();

    if (ctx.state === "suspended") {
        await ctx.resume();
    }

    const isCurrentlyPlaying = useJamStore.getState().transport.isPlaying;
    if (isCurrentlyPlaying) {
        pauseTransportPlayback();
        return;
    }

    loop.start();
    startVisualSyncLoop();
    useJamStore.getState().togglePlay();
}

export function pauseTransportPlayback(): void {
    if (scheduler) {
        scheduler.pause();
    }
    stopVisualSyncLoop();
    useJamStore.getState().pauseTransport();
}

export function stopTransportPlayback(): void {
    if (scheduler) {
        scheduler.stop();
    }
    stopVisualSyncLoop();
    resetSongPlayback();
    useJamStore.getState().stopTransport();
}

export function setTransportBpm(bpm: number): void {
    // LookaheadScheduler reads live BPM dynamically via getBpm(), so clamping/syncing here
    // ensures any future cached tempo state stays aligned on remote TRANSPORT_UPDATE / ROOM_SNAPSHOT.
    if (!Number.isFinite(bpm) || !scheduler) return;
    void Math.max(40, Math.min(240, Math.round(bpm)));
}

export function seekTransport(step: number): void {
    const safeStep = Number.isFinite(step) ? Math.max(0, Math.floor(step)) : 0;
    const state = useJamStore.getState();
    const mode = state.transport.playbackMode ?? state.transport.mode;

    // Clear queued visual ticks so the playhead snaps immediately to the sought step
    visualQueue.length = 0;

    if (mode === "song") {
        songStepCounter = safeStep;
        scheduler?.seek(safeStep % 16);
        state.setCurrentStep(safeStep);
        state.setSongBar(Math.floor(safeStep / 16));
    } else {
        const activePattern = state.transport.activePatternId
            ? state.patterns[state.transport.activePatternId]
            : undefined;
        const maxStep = Math.max(0, (activePattern?.lengthSteps ?? 16) - 1);
        const clampedStep = Math.min(safeStep, maxStep);

        songStepCounter = 0;
        scheduler?.seek(clampedStep);
        state.setCurrentStep(clampedStep);
    }
}