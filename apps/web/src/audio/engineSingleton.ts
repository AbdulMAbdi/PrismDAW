import {
    isMelodicChannel,
    isPercussionChannel,
    isSampledInstrumentId,
    PIANO_ROLL_MIN_STEP_SIZE,
    resolveChannelPatternVolume,
    resolvePatternChannels,
} from "@prismdaw/shared";
import type { AudioFrequencyBands, BoothClip, Channel, Pattern, SongClip } from "@prismdaw/shared";
import { AudioAnalyser } from "./analyser";
import { computeBoothAudibleDurationSec, getBoothBuffer } from "./boothCapture";
import { computeAutoGrowNextSteps, computeTrimmedPatternSteps } from "./liveInputUtils";
import { MixerEngine } from "./mixerEngine";
import {
    SampledInstrumentEngine,
    type SampledInstrumentLoadStatus,
} from "./sampledInstrumentEngine";
import { SynthEngine, midiToFrequency } from "./synthEngine";
import {
    LookaheadScheduler,
    secondsPerSixteenth,
    type ScheduledStepEvent,
} from "./scheduler";
import { useJamStore } from "@/store/useJamStore";

let audioCtx: AudioContext | null = null;
let synth: SynthEngine | null = null;
let mixerEngine: MixerEngine | null = null;
let sampledEngine: SampledInstrumentEngine | null = null;
let scheduler: LookaheadScheduler | null = null;
let audioAnalyser: AudioAnalyser | null = null;
const sampledStatusListeners = new Set<() => void>();
let unsubscribeSampledInternal: (() => void) | null = null;
let songStepCounter = 0;
let lastSubscribedPlaybackMode: string | null = null;
let unsubscribeModeWatcher: (() => void) | null = null;

// Continuous transport clock tracking for sub-step live recording quantization
let lastPatternStepIndex = 0;
let lastPatternStepAudioTime = 0;
let lastPatternStepDurationSec = 0.125;
let lastPatternTotalSteps = 16;
let hasScheduledPatternStep = false;
const loopWrapListeners = new Set<() => void>();
const activeCountInTimers: Array<ReturnType<typeof setTimeout>> = [];
let isCountingInNow = false;

interface GrowRecordingSession {
    patternId: string;
    initialBars: number;
    didAutoGrow: boolean;
    maxRecordedBar: number;
}
let activeGrowSession: GrowRecordingSession | null = null;

function initGrowSessionIfNeeded(): void {
    const state = useJamStore.getState();
    const mode = state.transport.playbackMode ?? state.transport.mode;
    if (!state.isNoteRecArmed || state.noteRecMode !== "grow" || mode !== "pattern") {
        activeGrowSession = null;
        return;
    }
    const activePattern = state.transport.activePatternId
        ? state.patterns[state.transport.activePatternId]
        : undefined;
    if (!activePattern) {
        activeGrowSession = null;
        return;
    }
    activeGrowSession = {
        patternId: activePattern.id,
        initialBars: Math.max(1, Math.round(activePattern.lengthSteps / 16)),
        didAutoGrow: false,
        maxRecordedBar: 0,
    };
}

/**
 * Reports that a live note or drum hit touched `stepPosition` in `patternId`
 * so trailing empty auto-grown bars can be trimmed accurately on Stop.
 */
export function markRecordedStepActivity(patternId: string, stepPosition: number): void {
    if (!activeGrowSession || activeGrowSession.patternId !== patternId) return;
    if (!Number.isFinite(stepPosition)) return;
    const barNumber = Math.max(1, Math.floor(Math.max(0, stepPosition) / 16) + 1);
    if (barNumber > activeGrowSession.maxRecordedBar) {
        activeGrowSession.maxRecordedBar = barNumber;
    }
}

function finalizeGrowSessionAndTrim(): void {
    const session = activeGrowSession;
    activeGrowSession = null;
    if (!session || !session.didAutoGrow) return;

    const state = useJamStore.getState();
    const pattern = state.patterns[session.patternId];
    if (!pattern) return;

    const currentBars = Math.max(1, Math.round(pattern.lengthSteps / 16));
    const trimmedSteps = computeTrimmedPatternSteps({
        initialBars: session.initialBars,
        currentBars,
        maxRecordedBar: session.maxRecordedBar,
    });
    if (trimmedSteps !== null && trimmedSteps !== pattern.lengthSteps) {
        state.setPatternLength(session.patternId, trimmedSteps);
    }
}

function triggerMetronomeClick(ctx: AudioContext, time: number, isDownbeat: boolean): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isDownbeat ? "triangle" : "sine";
    osc.frequency.setValueAtTime(isDownbeat ? 1320 : 880, time);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(isDownbeat ? 0.24 : 0.14, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.032);

    osc.connect(gain);
    // Routed directly to ctx.destination so it never bleeds into Mixer FX or offline .wav exports
    gain.connect(ctx.destination);

    osc.start(time);
    osc.stop(time + 0.04);
}

function cancelActiveCountIn(): void {
    while (activeCountInTimers.length > 0) {
        const timer = activeCountInTimers.pop();
        if (timer !== undefined) clearTimeout(timer);
    }
    if (isCountingInNow) {
        isCountingInNow = false;
        useJamStore.getState().setCountInBeat(null);
    }
}

export function subscribeLoopWrap(listener: () => void): () => void {
    loopWrapListeners.add(listener);
    return () => {
        loopWrapListeners.delete(listener);
    };
}

function notifyLoopWrap(): void {
    for (const listener of loopWrapListeners) {
        try {
            listener();
        } catch {
            // Never let a listener break scheduler timing
        }
    }
}

export function getContinuousPatternClock(): {
    continuousStep: number;
    totalSteps: number;
    stepDurationSec: number;
    isPlaying: boolean;
    isCountingIn: boolean;
    audioTime: number;
} {
    const state = useJamStore.getState();
    const activePattern = state.transport.activePatternId
        ? state.patterns[state.transport.activePatternId]
        : undefined;
    const totalSteps = Math.max(16, activePattern?.lengthSteps ?? lastPatternTotalSteps);
    const stepDurationSec = secondsPerSixteenth(state.transport.bpm);
    const now = audioCtx?.currentTime ?? 0;

    if (!state.transport.isPlaying || isCountingInNow || !hasScheduledPatternStep) {
        return {
            continuousStep: state.transport.currentStep % totalSteps,
            totalSteps,
            stepDurationSec,
            isPlaying: state.transport.isPlaying && !isCountingInNow,
            isCountingIn: isCountingInNow,
            audioTime: now,
        };
    }

    const deltaSec = now - lastPatternStepAudioTime;
    const rawContinuous = lastPatternStepIndex + deltaSec / Math.max(0.01, lastPatternStepDurationSec);
    const wrapped = ((rawContinuous % totalSteps) + totalSteps) % totalSteps;

    return {
        continuousStep: wrapped,
        totalSteps,
        stepDurationSec: lastPatternStepDurationSec,
        isPlaying: true,
        isCountingIn: false,
        audioTime: now,
    };
}

// Queue of scheduled steps waiting for AudioContext.currentTime to catch up
const visualQueue: ScheduledStepEvent[] = [];
// Transport-scheduled Booth clips (stopped on transport pause/stop/seek)
const activeBoothSources = new Set<AudioBufferSourceNode>();
// Isolated Booth editor preview source (never touches LookaheadScheduler or transport state)
let activeBoothPreviewSource: AudioBufferSourceNode | null = null;

function trackBoothSource(source: AudioBufferSourceNode | null): void {
    if (!source) return;
    activeBoothSources.add(source);
    source.onended = () => {
        activeBoothSources.delete(source);
    };
}

export function stopActiveBoothSources(): void {
    for (const source of activeBoothSources) {
        try {
            source.stop();
        } catch {
            // Ignore already-stopped AudioBufferSourceNodes
        }
        try {
            source.disconnect();
        } catch {
            // Ignore already-disconnected nodes
        }
    }
    activeBoothSources.clear();
}

export function stopBoothPreview(): void {
    if (!activeBoothPreviewSource) return;
    const source = activeBoothPreviewSource;
    activeBoothPreviewSource = null;
    try {
        source.onended = null;
        source.stop();
    } catch {
        // Ignore already-stopped AudioBufferSourceNodes
    }
    try {
        source.disconnect();
    } catch {
        // Ignore already-disconnected nodes
    }
}

export function getAudioCurrentTime(): number {
    return audioCtx?.currentTime ?? 0;
}

const SILENT_BANDS: Readonly<AudioFrequencyBands> = Object.freeze({
    bass: 0,
    mid: 0,
    treble: 0,
});

let rafId: number | null = null;

/**
 * Schedules any SongGrid-placed Booth clips (`kind === "booth"`) whose `startBar` matches
 * `effectiveStep / 16` on the exact downbeat (`effectiveStep % 16 === 0`).
 * Unplaced Booth takes stay strictly in the Booth editor and are never scheduled here.
 */
export function scheduleSongBoothClipsAtStep(
    engine: Pick<SynthEngine, "triggerBoothClip">,
    songClips: readonly SongClip[],
    boothClips: readonly BoothClip[],
    effectiveStep: number,
    eventTime: number,
    resolveBuffer: (clipId: string) => AudioBuffer | undefined = getBoothBuffer,
): AudioBufferSourceNode[] {
    if (effectiveStep < 0 || effectiveStep % 16 !== 0 || boothClips.length === 0) {
        return [];
    }

    const effectiveBar = Math.floor(effectiveStep / 16);
    const triggered: AudioBufferSourceNode[] = [];

    for (const songClip of songClips) {
        if (
            songClip.kind !== "booth" ||
            songClip.startBar !== effectiveBar ||
            !songClip.boothClipId
        ) {
            continue;
        }
        const boothClip = boothClips.find((c) => c.id === songClip.boothClipId);
        if (!boothClip) continue;
        const buffer = resolveBuffer(boothClip.id);
        if (!buffer) continue;

        const startAt = eventTime + Math.max(0, boothClip.startOffsetSec);
        const source = engine.triggerBoothClip(buffer, boothClip, startAt);
        if (source) {
            triggered.push(source);
        }
    }

    return triggered;
}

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
        const instrumentId = channel.instrumentId ?? channel.id;

        if (isSampledInstrumentId(instrumentId) && sampledEngine && mixerEngine) {
            const dest = mixerEngine.getInsertInput(channel.mixerTrack ?? 0);
            sampledEngine.triggerDrumHit(instrumentId, dest, playTime, velocity, reverbSend);
            continue;
        }

        const insertTarget =
            mixerEngine && (channel.mixerTrack ?? 0) > 0
                ? mixerEngine.getInsertInput(channel.mixerTrack!)
                : null;

        synthEngine.withTargetOutput(insertTarget, () => {
            if (channel.kind === "kick") {
                synthEngine.triggerKick(playTime, velocity, reverbSend);
            } else if (channel.kind === "snare") {
                synthEngine.triggerSnare(playTime, velocity, reverbSend);
            } else if (channel.kind === "hihat") {
                synthEngine.triggerHiHat(playTime, velocity, reverbSend);
            } else if (channel.kind === "percussion") {
                synthEngine.triggerPercussion(
                    instrumentId,
                    playTime,
                    velocity,
                    reverbSend,
                );
            }
        });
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
        const insertTarget =
            mixerEngine && (channel.mixerTrack ?? 0) > 0
                ? mixerEngine.getInsertInput(channel.mixerTrack!)
                : null;

        for (const note of notes) {
            // Schedule any note whose fractional startStep falls inside [stepInPattern, stepInPattern + 1)
            if (note.startStep < stepInPattern || note.startStep >= stepInPattern + 1) continue;

            const freqHz = midiToFrequency(note.midi);
            const sustainMultiplier =
                channel.kind === "guitar"
                    ? 1.35
                    : channel.kind === "piano"
                        ? 1.15
                        : 1.0;

            const subStepOffsetSec = (note.startStep - stepInPattern) * stepDurationSec;
            const jitterSec = Math.random() * 0.006;
            const playTime = eventTime + subStepOffsetSec + jitterSec;
            const durationSec =
                Math.max(PIANO_ROLL_MIN_STEP_SIZE, note.durationSteps) *
                stepDurationSec *
                sustainMultiplier;
            const instrumentId = channel.instrumentId ?? channel.id;

            if (isSampledInstrumentId(instrumentId) && sampledEngine && mixerEngine) {
                const dest = mixerEngine.getInsertInput(channel.mixerTrack ?? 0);
                sampledEngine.triggerNote(
                    instrumentId,
                    dest,
                    playTime,
                    note.midi,
                    durationSec,
                    note.velocity * channelVolume,
                    reverbSend,
                );
                continue;
            }

            synthEngine.withTargetOutput(insertTarget, () => {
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
            });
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

export function getMixerEngine(): MixerEngine | null {
    return mixerEngine;
}

export function getSampledEngine(): SampledInstrumentEngine | null {
    return sampledEngine;
}

export function getSampledInstrumentStatus(instrumentId: string): SampledInstrumentLoadStatus {
    return sampledEngine?.getStatus(instrumentId) ?? "idle";
}

export function subscribeSampledStatus(listener: () => void): () => void {
    sampledStatusListeners.add(listener);
    return () => {
        sampledStatusListeners.delete(listener);
    };
}

function syncSampledChannelsWithStore(): void {
    if (!sampledEngine || !mixerEngine) return;
    const { patterns, channels } = useJamStore.getState();
    const activeRoutes: Array<{ instrumentId: string; destination: AudioNode }> = [];
    const seen = new Set<string>();

    for (const pattern of Object.values(patterns)) {
        const patternChannels = resolvePatternChannels(pattern, channels);
        for (const ch of Object.values(patternChannels)) {
            const instrumentId = ch.instrumentId ?? ch.id;
            if (!isSampledInstrumentId(instrumentId)) continue;
            const track = ch.mixerTrack ?? 0;
            const dedupeKey = `${instrumentId}:${track}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);
            const destination = mixerEngine.getInsertInput(track);
            activeRoutes.push({ instrumentId, destination });
            void sampledEngine.preload(instrumentId, destination);
        }
    }

    sampledEngine.pruneUnused(activeRoutes);
}

export function readMixerInsertPeak(insertId: number): number {
    if (!mixerEngine) return 0;
    return mixerEngine.readInsertPeak(insertId);
}

export function readMixerLimiterReductionDb(insertId: number, slotId: string): number {
    if (!mixerEngine) return 0;
    return mixerEngine.readLimiterReductionDb(insertId, slotId);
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
    mixer: MixerEngine;
    sampled: SampledInstrumentEngine;
    scheduler: LookaheadScheduler;
    analyser: AudioAnalyser;
} {
    if (typeof window === "undefined") {
        throw new Error("Audio engine can only be initialized in the browser");
    }

    if (!audioCtx || !synth || !mixerEngine || !sampledEngine || !scheduler || !audioAnalyser) {
        const ctx = new AudioContext();
        const mixer = new MixerEngine(ctx, { enableMeters: true });
        const initialStoreState = useJamStore.getState();
        mixer.applyState(initialStoreState.mixer, initialStoreState.transport.bpm);

        const engine = new SynthEngine(ctx, mixer.getInsertInput(0));
        const sampled = new SampledInstrumentEngine(ctx, {
            reverbConvolver: engine.reverbConvolver,
        });
        unsubscribeSampledInternal?.();
        unsubscribeSampledInternal = sampled.subscribe(() => {
            for (const listener of sampledStatusListeners) {
                listener();
            }
        });
        const analyser = new AudioAnalyser();
        analyser.attachAnalyser(mixer.getMasterAnalyser() ?? engine.analyser);

        mixerEngine = mixer;
        sampledEngine = sampled;
        syncSampledChannelsWithStore();

        useJamStore.subscribe((next, prev) => {
            if (next.mixer !== prev.mixer || next.transport.bpm !== prev.transport.bpm) {
                mixer.applyState(next.mixer, next.transport.bpm);
            }
            if (next.patterns !== prev.patterns || next.channels !== prev.channels) {
                syncSampledChannelsWithStore();
            }
        });

        const loop = new LookaheadScheduler(
            ctx,
            (event) => {
                const { transport, patterns, songClips, channels, boothClips } = useJamStore.getState();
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
                        stopActiveBoothSources();
                        stopVisualSyncLoop();
                        resetSongPlayback();
                        useJamStore.getState().stopTransport();
                        return;
                    }

                    const effectiveStep = transport.loopEnabled
                        ? songStepCounter % totalSongSteps
                        : songStepCounter;
                    const effectiveBar = Math.floor(effectiveStep / 16);

                    if (useJamStore.getState().metronomeEnabled && effectiveStep % 4 === 0) {
                        triggerMetronomeClick(ctx, event.time, effectiveStep % 16 === 0);
                    }

                    if (effectiveStep % 16 === 0 || transport.songBar !== effectiveBar) {
                        useJamStore.getState().setSongBar(effectiveBar);
                    }

                    // Trigger ONLY SongGrid-placed Booth clips aligned to the start of this bar
                    const triggeredBoothSources = scheduleSongBoothClipsAtStep(
                        engine,
                        songClips,
                        boothClips,
                        effectiveStep,
                        event.time,
                    );
                    for (const source of triggeredBoothSources) {
                        trackBoothSource(source);
                    }

                    const activeClips = songClips.filter(
                        (clip) =>
                            clip.kind !== "booth" &&
                            Boolean(clip.patternId) &&
                            effectiveBar >= clip.startBar &&
                            effectiveBar < clip.startBar + clip.lengthBars,
                    );

                    for (const clip of activeClips) {
                        if (!clip.patternId) continue;
                        const pattern = patterns[clip.patternId];
                        if (!pattern) continue;

                        const patternLen = Math.max(1, pattern.lengthSteps);
                        const clipStepOffset = effectiveStep - clip.startBar * 16;
                        const localStep = ((clipStepOffset % patternLen) + patternLen) % patternLen;

                        schedulePatternAtStep(
                            engine,
                            pattern,
                            resolvePatternChannels(pattern, channels),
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
                    if (activeBoothSources.size > 0) {
                        stopActiveBoothSources();
                    }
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

                    // Grow mode: seamlessly expand +1 bar right before the playhead reaches the loop boundary
                    const liveState = useJamStore.getState();
                    const nextGrowSteps = computeAutoGrowNextSteps({
                        currentStep: stepInPattern,
                        totalSteps: patternLen,
                        isNoteRecArmed: liveState.isNoteRecArmed,
                        mode: liveState.noteRecMode,
                    });
                    if (nextGrowSteps !== null) {
                        if (!activeGrowSession || activeGrowSession.patternId !== activePattern.id) {
                            activeGrowSession = {
                                patternId: activePattern.id,
                                initialBars: Math.max(1, Math.round(patternLen / 16)),
                                didAutoGrow: true,
                                maxRecordedBar: 0,
                            };
                        } else {
                            activeGrowSession.didAutoGrow = true;
                        }
                        liveState.setPatternLength(activePattern.id, nextGrowSteps);
                    }

                    const effectiveTotalSteps = nextGrowSteps ?? patternLen;
                    if (hasScheduledPatternStep && stepInPattern === 0 && lastPatternStepIndex > 0) {
                        notifyLoopWrap();
                    }
                    lastPatternStepIndex = stepInPattern;
                    lastPatternStepAudioTime = event.time;
                    lastPatternStepDurationSec = stepDurationSec;
                    lastPatternTotalSteps = effectiveTotalSteps;
                    hasScheduledPatternStep = true;

                    if (liveState.metronomeEnabled && stepInPattern % 4 === 0) {
                        triggerMetronomeClick(ctx, event.time, stepInPattern % 16 === 0);
                    }

                    schedulePatternAtStep(
                        engine,
                        activePattern,
                        resolvePatternChannels(activePattern, channels),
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

        // Immediately stop any active live Booth sources if the user switches away from Song mode
        if (!unsubscribeModeWatcher) {
            const initialTransport = useJamStore.getState().transport;
            lastSubscribedPlaybackMode = initialTransport.playbackMode ?? initialTransport.mode;
            unsubscribeModeWatcher = useJamStore.subscribe((state) => {
                const nextMode = state.transport.playbackMode ?? state.transport.mode;
                if (lastSubscribedPlaybackMode === "song" && nextMode !== "song") {
                    stopActiveBoothSources();
                }
                lastSubscribedPlaybackMode = nextMode;
            });
        }
    }

    return {
        audioCtx,
        synth,
        mixer: mixerEngine,
        sampled: sampledEngine,
        scheduler,
        analyser: audioAnalyser,
    };
}

function beginPlaybackWithOptionalCountIn(ctx: AudioContext, loop: LookaheadScheduler): void {
    const state = useJamStore.getState();
    const mode = state.transport.playbackMode ?? state.transport.mode;
    const shouldCountIn = state.isNoteRecArmed && state.countInEnabled && mode === "pattern";

    if (!shouldCountIn) {
        hasScheduledPatternStep = false;
        initGrowSessionIfNeeded();
        useJamStore.getState().togglePlay();
        mixerEngine?.setTransportState(true, true);
        loop.start();
        startVisualSyncLoop();
        return;
    }

    cancelActiveCountIn();
    isCountingInNow = true;
    const beatSec = 60 / Math.max(40, Math.min(240, state.transport.bpm));
    const startAudioTime = ctx.currentTime + 0.04;

    for (let beat = 0; beat < 4; beat += 1) {
        const beatAudioTime = startAudioTime + beat * beatSec;
        triggerMetronomeClick(ctx, beatAudioTime, beat === 0);
        const delayMs = Math.max(0, (beatAudioTime - ctx.currentTime) * 1000);
        const timer = setTimeout(() => {
            if (!isCountingInNow) return;
            useJamStore.getState().setCountInBeat(beat + 1);
        }, delayMs);
        activeCountInTimers.push(timer);
    }

    const launchDelayMs = Math.max(0, (startAudioTime + 4 * beatSec - ctx.currentTime) * 1000);
    const launchTimer = setTimeout(() => {
        if (!isCountingInNow) return;
        isCountingInNow = false;
        useJamStore.getState().setCountInBeat(null);
        hasScheduledPatternStep = false;
        initGrowSessionIfNeeded();
        if (!useJamStore.getState().transport.isPlaying) {
            useJamStore.getState().togglePlay();
        }
        mixerEngine?.setTransportState(true, true);
        loop.start();
        startVisualSyncLoop();
    }, launchDelayMs);
    activeCountInTimers.push(launchTimer);
}

export async function startTransportPlayback(): Promise<number> {
    const { audioCtx: ctx, scheduler: loop } = getAudioEngine();

    if (ctx.state !== "running") {
        await ctx.resume();
    }

    const isCurrentlyPlaying = useJamStore.getState().transport.isPlaying;
    if (!isCurrentlyPlaying && !isCountingInNow) {
        beginPlaybackWithOptionalCountIn(ctx, loop);
    }

    return ctx.currentTime;
}

export async function toggleTransportPlayback(): Promise<void> {
    const { audioCtx: ctx, scheduler: loop } = getAudioEngine();

    if (ctx.state !== "running") {
        await ctx.resume();
    }

    if (isCountingInNow) {
        pauseTransportPlayback();
        return;
    }

    const isCurrentlyPlaying = useJamStore.getState().transport.isPlaying;
    if (isCurrentlyPlaying) {
        pauseTransportPlayback();
        return;
    }

    beginPlaybackWithOptionalCountIn(ctx, loop);
}

export function pauseTransportPlayback(): void {
    cancelActiveCountIn();
    if (scheduler) {
        scheduler.pause();
    }
    hasScheduledPatternStep = false;
    notifyLoopWrap();
    finalizeGrowSessionAndTrim();
    mixerEngine?.setTransportState(false, true);
    sampledEngine?.stopAll();
    stopActiveBoothSources();
    stopVisualSyncLoop();
    useJamStore.getState().pauseTransport();
}

export function stopTransportPlayback(): void {
    cancelActiveCountIn();
    if (scheduler) {
        scheduler.stop();
    }
    hasScheduledPatternStep = false;
    notifyLoopWrap();
    finalizeGrowSessionAndTrim();
    mixerEngine?.setTransportState(false, true);
    sampledEngine?.stopAll();
    stopActiveBoothSources();
    stopVisualSyncLoop();
    resetSongPlayback();
    useJamStore.getState().stopTransport();
}

export async function startBoothPreview(
    clip: BoothClip,
    startElapsedSec = 0,
): Promise<{ startedAtAudioTime: number; audibleDurationSec: number } | null> {
    const buffer = getBoothBuffer(clip.id);
    if (!buffer) return null;

    const { audioCtx: ctx, synth: engine } = getAudioEngine();
    if (ctx.state !== "running") {
        await ctx.resume();
    }

    stopBoothPreview();

    const audibleDurationSec = computeBoothAudibleDurationSec(clip);
    if (audibleDurationSec <= 0.005) return null;

    const safeRate = Number.isFinite(clip.playbackRate)
        ? Math.max(0.5, Math.min(1.5, clip.playbackRate))
        : 1;
    const clampedElapsed = Math.max(0, Math.min(audibleDurationSec, startElapsedSec));
    const bufferOffsetSec = clampedElapsed * safeRate;
    const startAt = ctx.currentTime + 0.01;

    const source = engine.triggerBoothClip(buffer, clip, startAt, bufferOffsetSec);
    if (!source) return null;

    activeBoothPreviewSource = source;
    source.onended = () => {
        if (activeBoothPreviewSource === source) {
            activeBoothPreviewSource = null;
        }
    };

    return { startedAtAudioTime: startAt, audibleDurationSec };
}

export async function auditionBoothClip(clip: BoothClip): Promise<boolean> {
    const result = await startBoothPreview(clip, 0);
    return result !== null;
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
    stopActiveBoothSources();
    mixerEngine?.setTransportState(state.transport.isPlaying, true);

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