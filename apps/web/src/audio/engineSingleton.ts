import { SynthEngine } from "./synthEngine";
import { LookaheadScheduler, type ScheduledStepEvent } from "./scheduler";
import { useJamStore } from "@/store/useJamStore";

let audioCtx: AudioContext | null = null;
let synth: SynthEngine | null = null;
let scheduler: LookaheadScheduler | null = null;

// Queue of scheduled steps waiting for AudioContext.currentTime to catch up
const visualQueue: ScheduledStepEvent[] = [];
let rafId: number | null = null;

function startVisualSyncLoop() {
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

function stopVisualSyncLoop() {
    if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
    }
    visualQueue.length = 0;
}

export function getAudioEngine() {
    if (typeof window === "undefined") {
        throw new Error("Audio engine can only run in the browser");
    }

    if (!audioCtx) {
        audioCtx = new AudioContext();
        synth = new SynthEngine(audioCtx); // Instantiated once here

        scheduler = new LookaheadScheduler(
            audioCtx,
            (event) => {
                const { channels, patterns, transport } = useJamStore.getState();
                const activePattern = transport.activePatternId
                    ? patterns[transport.activePatternId]
                    : undefined;
                if (!activePattern) return;

                // 1. Trigger active instruments on the hardware audio clock
                for (const [channelId, channel] of Object.entries(channels)) {
                    if (channel.muted) continue;
                    const step = activePattern.stepsByChannel[channelId]?.[event.step];
                    if (!step?.active) continue;

                    if (channel.kind === "kick") synth!.triggerKick(event.time, step.velocity);
                    if (channel.kind === "snare") synth!.triggerSnare(event.time, step.velocity);
                    if (channel.kind === "hihat") synth!.triggerHiHat(event.time, step.velocity);
                    if (channel.kind === "synth") synth!.triggerSynthNote(event.time, 220, step.velocity);
                }

                // TODO(audio): iterate activePattern.notesByChannel for notes starting on event.step, compute durationSec and freqHz, and trigger piano/guitar/synth

                // 2. Push to visual queue so the UI playhead updates at the exact audible moment
                visualQueue.push(event);
            },
            () => useJamStore.getState().transport.bpm
        );
    }

    return { audioCtx, synth: synth!, scheduler: scheduler! };
}

// Call this directly from TransportBar's Play/Stop button onClick
export async function toggleTransportPlayback() {
    const { audioCtx, scheduler } = getAudioEngine();

    if (audioCtx.state === "suspended") {
        await audioCtx.resume();
    }

    const isCurrentlyPlaying = useJamStore.getState().transport.isPlaying;
    if (isCurrentlyPlaying) {
        scheduler.stop();
        stopVisualSyncLoop();
    } else {
        scheduler.start();
        startVisualSyncLoop();
    }

    useJamStore.getState().togglePlay();
}