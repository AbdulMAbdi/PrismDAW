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

// Queue of scheduled steps waiting for AudioContext.currentTime to catch up
const visualQueue: ScheduledStepEvent[] = [];
let rafId: number | null = null;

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

export function getAudioEngine(): {
    audioCtx: AudioContext;
    synth: SynthEngine;
    scheduler: LookaheadScheduler;
} {
    if (typeof window === "undefined") {
        throw new Error("Audio engine can only be initialized in the browser");
    }

    if (!audioCtx || !synth || !scheduler) {
        const ctx = new AudioContext();
        const engine = new SynthEngine(ctx);

        const loop = new LookaheadScheduler(
            ctx,
            (event) => {
                const { channels, patterns, transport } = useJamStore.getState();
                // TODO(audio): check transport.playbackMode ("pattern" vs "song") and resolve active pattern/clips for the current bar and step
                const activePattern = transport.activePatternId
                    ? patterns[transport.activePatternId]
                    : undefined;
                if (!activePattern) return;

                const stepDurationSec = secondsPerSixteenth(transport.bpm);

                for (const [channelId, channel] of Object.entries(channels)) {
                    if (channel.muted) continue;

                    // 1. Trigger 16-step Channel Rack hits (drums & default mono synth steps)
                    const step = activePattern.stepsByChannel[channelId]?.[event.step];
                    if (step?.active) {
                        if (channel.kind === "kick") engine.triggerKick(event.time, step.velocity);
                        if (channel.kind === "snare") engine.triggerSnare(event.time, step.velocity);
                        if (channel.kind === "hihat") engine.triggerHiHat(event.time, step.velocity);
                        if (channel.kind === "synth") {
                            engine.triggerSynthNote(event.time, 220, step.velocity);
                        }
                    }

                    // 2. Trigger Piano Roll melodic notes starting on this step
                    const channelNotes = activePattern.notesByChannel[channelId] ?? [];
                    for (const note of channelNotes) {
                        if (note.startStep !== event.step) continue;

                        const freqHz = midiToFrequency(note.midi);

                        // Natural legato ring-over for acoustic/electric instruments
                        const sustainMultiplier =
                            channel.kind === "guitar"
                                ? 1.35
                                : channel.kind === "piano"
                                    ? 1.15
                                    : 1.0;

                        // Subtle forward micro-timing humanization (0 to +6ms so chords feel played)
                        const humanizeOffsetSec = Math.random() * 0.006;
                        const playTime = event.time + humanizeOffsetSec;
                        const durationSec = note.durationSteps * stepDurationSec * sustainMultiplier;

                        if (channel.kind === "piano") {
                            engine.triggerPiano(playTime, freqHz, durationSec, note.velocity);
                        } else if (channel.kind === "guitar") {
                            engine.triggerGuitar(playTime, freqHz, durationSec, note.velocity);
                        } else if (channel.kind === "synth") {
                            engine.triggerSynthNote(playTime, freqHz, note.velocity);
                        }
                    }
                }

                // 3. Queue step for visual playhead sync on requestAnimationFrame
                visualQueue.push(event);
            },
            () => useJamStore.getState().transport.bpm
        );

        audioCtx = ctx;
        synth = engine;
        scheduler = loop;
    }

    return { audioCtx, synth, scheduler };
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
    } else {
        loop.start();
        startVisualSyncLoop();
    }

    useJamStore.getState().togglePlay();
}