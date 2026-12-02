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
    stepInBar: number,
    eventTime: number,
    stepDurationSec: number,
    visualStepIndex: number,
): void {
    const allChannels = Object.values(channels);
    const anySoloed = allChannels.some((ch) => ch.solo);

    const isChannelAudible = (ch: Channel): boolean => {
        if (ch.muted) return false;
        if (anySoloed) return ch.solo;
        return true;
    };

    // 1. Step sequencer channels (drums & step-triggered synth)
    // TODO(audio): restrict step-sequencer trigger loop to percussion channels (kick, snare, hihat) so melodic instruments trigger exclusively from notesByChannel
    for (const channel of allChannels) {
        if (!isChannelAudible(channel)) continue;

        const steps = pattern.stepsByChannel[channel.id];
        const step = steps?.[stepInBar];
        if (!step?.active) continue;

        const jitterSec = Math.random() * 0.006;
        const playTime = eventTime + jitterSec;
        const velocity = step.velocity * channel.volume;

        if (channel.kind === "kick") {
            synthEngine.triggerKick(playTime, velocity);
        } else if (channel.kind === "snare") {
            synthEngine.triggerSnare(playTime, velocity);
        } else if (channel.kind === "hihat") {
            synthEngine.triggerHiHat(playTime, velocity);
        } else if (channel.kind === "synth") {
            synthEngine.triggerSynthNote(playTime, 220, velocity);
        }
    }

    // 2. Melodic Piano Roll notes starting at stepInBar
    for (const channel of allChannels) {
        if (!isChannelAudible(channel)) continue;
        if (channel.kind !== "piano" && channel.kind !== "guitar" && channel.kind !== "synth") {
            continue;
        }

        const notes = pattern.notesByChannel[channel.id] ?? [];
        for (const note of notes) {
            if (note.startStep !== stepInBar) continue;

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
                synthEngine.triggerPiano(playTime, freqHz, durationSec, note.velocity * channel.volume);
            } else if (channel.kind === "guitar") {
                synthEngine.triggerGuitar(playTime, freqHz, durationSec, note.velocity * channel.volume);
            } else if (channel.kind === "synth") {
                synthEngine.triggerSynthNote(playTime, freqHz, note.velocity * channel.volume);
            }
        }
    }

    // 3. Queue UI playhead highlight for requestAnimationFrame consumption
    visualQueue.push({
        time: eventTime,
        step: visualStepIndex,
    });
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
    // Returns the active analyser bus without creating an AudioContext before user interaction
    // TODO(audio): keep FFT band reads on mutable refs inside ShaderCanvas rAF loop (never in Zustand state)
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
                const stepInBar = event.step % 16;
                if (mode === "song") {
                    const currentBar = Math.floor(songStepCounter / 16);
                    const localStep = songStepCounter % 16;

                    const songLengthBars =
                        songClips.length > 0
                            ? Math.max(...songClips.map((clip) => clip.startBar + clip.lengthBars))
                            : 1;
                    if (!transport.loopEnabled && currentBar >= songLengthBars) {
                        // Optional: stop playback cleanly when loop is off and song reaches the end
                        loop.stop();
                        stopVisualSyncLoop();
                        resetSongPlayback();
                        useJamStore.getState().setSongBar(0);
                        useJamStore.getState().togglePlay();
                        return;
                    }

                    const effectiveBar = transport.loopEnabled
                        ? currentBar % songLengthBars
                        : currentBar;

                    if (localStep === 0 || transport.songBar !== effectiveBar) {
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
                        // TODO(audio): resolve multi-bar clip offsets via (songStepCounter - clip.startBar * 16) % pattern.lengthSteps instead of assuming 16-step patterns
                        schedulePatternAtStep(
                            engine,
                            pattern,
                            channels,
                            localStep,
                            event.time,
                            stepDurationSec,
                            songStepCounter,
                        );
                    }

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

                    schedulePatternAtStep(
                        engine,
                        activePattern,
                        channels,
                        stepInBar,
                        event.time,
                        stepDurationSec,
                        stepInBar,
                    );
                }
            },
            () => useJamStore.getState().transport.bpm,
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
        loop.stop();
        stopVisualSyncLoop();
        resetSongPlayback();
        useJamStore.getState().setSongBar(0);
    } else {
        loop.start();
        startVisualSyncLoop();
    }

    useJamStore.getState().togglePlay();
}

export function pauseTransportPlayback(): void {
    // TODO(audio): pause LookaheadScheduler without resetting currentStep, songBar, or songStepCounter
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

export function seekTransport(step: number): void {
    // TODO(audio): clamp step, call scheduler.seek(step), and sync songStepCounter, currentStep, and songBar in store
    void step;
}