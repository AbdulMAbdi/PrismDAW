import type {
    Channel,
    InstrumentPreset,
    Pattern,
    SongClip,
    Step,
    TransportState,
} from "./types/daw";
import type { RoomSnapshot } from "./types/realtime";
import type { ShaderUniforms } from "./types/shader";

export const DEFAULT_SONG_TITLE = "Untitled Session";
export const DEFAULT_CHANNEL_VOLUME = 0.75;
export const PIANO_ROLL_MIN_MIDI = 36; // C2
export const PIANO_ROLL_MAX_MIDI = 96; // C7
export const PIANO_ROLL_DEFAULT_CENTER_MIDI = 54; // F#3 (centers C3–C4)
export const PIANO_ROLL_BASS_CENTER_MIDI = 44; // G#2 (centers C2–C3)
export const PIANO_ROLL_SNAP_OPTIONS = [1, 0.5, 0.25, 0.125] as const;
export const PIANO_ROLL_MIN_STEP_SIZE = 0.125;

export function clampPianoMidi(midi: number): number {
    if (!Number.isFinite(midi)) return PIANO_ROLL_DEFAULT_CENTER_MIDI;
    return Math.max(PIANO_ROLL_MIN_MIDI, Math.min(PIANO_ROLL_MAX_MIDI, Math.round(midi)));
}

/**
 * Rounds fractional step positions/durations to 3 decimal places (sufficient for 1/8 step = 0.125)
 * to eliminate IEEE-754 floating-point drift such as 0.30000000000000004.
 */
export function roundStep(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.round(value * 1000) / 1000;
}

/**
 * Clamps and rounds a PianoNote's fractional startStep and durationSteps within a pattern's length.
 */
export function normalizePianoNoteTiming(
    startStep: number,
    durationSteps: number,
    patternLengthSteps: number,
): { startStep: number; durationSteps: number } {
    const safeLength = Math.max(1, Number.isFinite(patternLengthSteps) ? patternLengthSteps : 16);
    const maxStart = Math.max(0, roundStep(safeLength - PIANO_ROLL_MIN_STEP_SIZE));
    const safeStart = roundStep(
        Math.max(0, Math.min(maxStart, Number.isFinite(startStep) ? startStep : 0)),
    );
    const maxDuration = Math.max(PIANO_ROLL_MIN_STEP_SIZE, roundStep(safeLength - safeStart));
    const safeDuration = roundStep(
        Math.max(
            PIANO_ROLL_MIN_STEP_SIZE,
            Math.min(maxDuration, Number.isFinite(durationSteps) ? durationSteps : 1),
        ),
    );
    return { startStep: safeStart, durationSteps: safeDuration };
}

/**
 * Computes a moved PianoNote's snapped fractional startStep and clamped MIDI pitch
 * from pointer drag deltas (positive deltaPxY moves downward toward lower MIDI pitches).
 */
export function computeMovedNotePosition(params: {
    initialMidi: number;
    initialStartStep: number;
    durationSteps: number;
    totalSteps: number;
    snapStep: number;
    deltaPxX: number;
    deltaPxY: number;
    stepWidthPx: number;
    rowHeightPx: number;
}): { midi: number; startStep: number } {
    const safeSnap =
        Number.isFinite(params.snapStep) && params.snapStep > 0 ? params.snapStep : 1;
    const safeStepWidth = Math.max(1, params.stepWidthPx);
    const safeRowHeight = Math.max(1, params.rowHeightPx);

    const deltaSteps = roundStep(
        Math.round(params.deltaPxX / safeStepWidth / safeSnap) * safeSnap,
    );
    const maxStartStep = roundStep(Math.max(0, params.totalSteps - params.durationSteps));
    const startStep = roundStep(
        Math.max(0, Math.min(maxStartStep, params.initialStartStep + deltaSteps)),
    );

    const deltaSemitones = -Math.round(params.deltaPxY / safeRowHeight);
    const midi = clampPianoMidi(params.initialMidi + deltaSemitones);

    return { midi, startStep };
}

export const INSTRUMENT_CATALOG: readonly InstrumentPreset[] = [
    { id: "kick", label: "Kick 808", kind: "kick", category: "percussion", defaultColor: "#22d3ee" },
    { id: "snare", label: "Snare Clap", kind: "snare", category: "percussion", defaultColor: "#f472b6" },
    { id: "hihat", label: "Closed Hat", kind: "hihat", category: "percussion", defaultColor: "#facc15" },
    { id: "open-hat", label: "Open Hat", kind: "percussion", category: "percussion", defaultColor: "#fde047" },
    { id: "clap", label: "Clap", kind: "percussion", category: "percussion", defaultColor: "#fb7185" },
    { id: "rimshot", label: "Rimshot", kind: "percussion", category: "percussion", defaultColor: "#fca5a5" },
    { id: "tom-low", label: "Low Tom", kind: "percussion", category: "percussion", defaultColor: "#2dd4bf" },
    { id: "tom-mid", label: "Mid Tom", kind: "percussion", category: "percussion", defaultColor: "#34d399" },
    { id: "tom-high", label: "High Tom", kind: "percussion", category: "percussion", defaultColor: "#60a5fa" },
    { id: "cowbell", label: "Cowbell", kind: "percussion", category: "percussion", defaultColor: "#f59e0b" },
    { id: "shaker", label: "Shaker", kind: "percussion", category: "percussion", defaultColor: "#cbd5e1" },
    { id: "synth", label: "Prism Lead", kind: "synth", category: "melodic", defaultColor: "#a78bfa" },
    { id: "piano", label: "Prism Keys", kind: "piano", category: "melodic", defaultColor: "#38bdf8" },
    { id: "guitar", label: "Nylon Pluck", kind: "guitar", category: "melodic", defaultColor: "#fb923c" },
    { id: "electric-piano", label: "Electric Piano", kind: "melodic", category: "melodic", defaultColor: "#7dd3fc" },
    { id: "clavinet", label: "Clavinet", kind: "melodic", category: "melodic", defaultColor: "#fbbf24" },
    { id: "organ", label: "Drawbar Organ", kind: "melodic", category: "melodic", defaultColor: "#c084fc" },
    { id: "clean-guitar", label: "Clean Guitar", kind: "melodic", category: "melodic", defaultColor: "#fdba74" },
    { id: "muted-guitar", label: "Muted Guitar", kind: "melodic", category: "melodic", defaultColor: "#d97706" },
    { id: "poly-pad", label: "Poly Pad", kind: "melodic", category: "melodic", defaultColor: "#818cf8" },
    { id: "synth-lead", label: "Synth Lead", kind: "melodic", category: "melodic", defaultColor: "#e879f9" },
    { id: "arp-pluck", label: "Arp Pluck", kind: "melodic", category: "melodic", defaultColor: "#22d3ee" },
    { id: "sub-bass", label: "Sub Bass", kind: "bass", category: "melodic", defaultColor: "#10b981" },
    { id: "acid-bass", label: "Acid Bass", kind: "bass", category: "melodic", defaultColor: "#84cc16" },
    { id: "reese-bass", label: "Reese Bass", kind: "bass", category: "melodic", defaultColor: "#6366f1" },
    { id: "pluck-bass", label: "Pluck Bass", kind: "bass", category: "melodic", defaultColor: "#14b8a6" },
    { id: "fm-bass", label: "FM Bass", kind: "bass", category: "melodic", defaultColor: "#ec4899" },
    { id: "analog-bass", label: "Analog Bass", kind: "bass", category: "melodic", defaultColor: "#f97316" },
    { id: "dub-bass", label: "Dub Bass", kind: "bass", category: "melodic", defaultColor: "#06b6d4" },
    // TODO(instruments): register additional procedural drum & synth presets here
];

export function isPercussionChannel(channel: Pick<Channel, "kind"> | undefined): boolean {
    if (!channel) return false;
    return (
        channel.kind === "kick" ||
        channel.kind === "snare" ||
        channel.kind === "hihat" ||
        channel.kind === "percussion"
    );
}

export function isMelodicChannel(channel: Pick<Channel, "kind"> | undefined): boolean {
    if (!channel) return false;
    return (
        channel.kind === "piano" ||
        channel.kind === "guitar" ||
        channel.kind === "synth" ||
        channel.kind === "bass" ||
        channel.kind === "melodic"
    );
}

export function createEmptySteps(length = 16): Step[] {
    return Array.from({ length }, (_, index) => ({
        index,
        active: false,
        velocity: 0.85,
    }));
}

export function createDefaultReverbByChannel(
    channelIds: readonly string[] = DEFAULT_CHANNEL_ORDER,
): Record<string, number> {
    const map: Record<string, number> = {};
    for (const id of channelIds) {
        map[id] = 0;
    }
    return map;
}

export function createDefaultVolumeByChannel(
    channelIds: readonly string[] = DEFAULT_CHANNEL_ORDER,
    defaultVolume = DEFAULT_CHANNEL_VOLUME,
): Record<string, number> {
    const clamped = Number.isFinite(defaultVolume)
        ? Math.max(0, Math.min(1, defaultVolume))
        : DEFAULT_CHANNEL_VOLUME;
    const map: Record<string, number> = {};
    for (const id of channelIds) {
        map[id] = clamped;
    }
    return map;
}

export function resolveChannelPatternVolume(
    pattern: Pick<Pattern, "volumeByChannel"> | undefined,
    channel: Pick<Channel, "id" | "volume"> | undefined,
    fallback = DEFAULT_CHANNEL_VOLUME,
): number {
    const channelId = channel?.id;
    const patternVol = channelId ? pattern?.volumeByChannel?.[channelId] : undefined;
    if (typeof patternVol === "number" && Number.isFinite(patternVol)) {
        return Math.max(0, Math.min(1, patternVol));
    }
    const channelVol = channel?.volume;
    if (typeof channelVol === "number" && Number.isFinite(channelVol)) {
        return Math.max(0, Math.min(1, channelVol));
    }
    return Math.max(0, Math.min(1, fallback));
}
export const DEFAULT_CHANNEL_ORDER = [
    "kick",
    "snare",
    "hihat",
    "synth",
    "piano",
    "guitar",
    "sub-bass",
] as const;

export function createDefaultChannels(): Record<string, Channel> {
    return {
        kick: {
            id: "kick",
            instrumentId: "kick",
            name: "Kick 808",
            kind: "kick",
            color: "#22d3ee",
            volume: 0.9,
            pan: 0,
            reverbSend: 0,
            muted: false,
            solo: false,
            order: 0,
        },
        snare: {
            id: "snare",
            instrumentId: "snare",
            name: "Snare Clap",
            kind: "snare",
            color: "#f472b6",
            volume: 0.8,
            pan: 0,
            reverbSend: 0.1,
            muted: false,
            solo: false,
            order: 1,
        },
        hihat: {
            id: "hihat",
            instrumentId: "hihat",
            name: "Closed Hat",
            kind: "hihat",
            color: "#facc15",
            volume: 0.7,
            pan: 0.1,
            reverbSend: 0.05,
            muted: false,
            solo: false,
            order: 2,
        },
        synth: {
            id: "synth",
            instrumentId: "synth",
            name: "Prism Lead",
            kind: "synth",
            color: "#a78bfa",
            volume: 0.75,
            pan: -0.05,
            reverbSend: 0.2,
            muted: false,
            solo: false,
            order: 3,
            synthParams: {
                waveform: "sawtooth",
                attack: 0.01,
                decay: 0.18,
                sustain: 0.5,
                release: 0.25,
                cutoff: 2400,
                resonance: 3.5,
                detune: 8,
                gain: 0.75,
            },
        },
        piano: {
            id: "piano",
            instrumentId: "piano",
            name: "Prism Keys",
            kind: "piano",
            color: "#38bdf8",
            volume: 0.8,
            pan: -0.1,
            reverbSend: 0.25,
            muted: false,
            solo: false,
            order: 4,
        },
        guitar: {
            id: "guitar",
            instrumentId: "guitar",
            name: "Nylon Pluck",
            kind: "guitar",
            color: "#fb923c",
            volume: 0.8,
            pan: 0.1,
            reverbSend: 0.2,
            muted: false,
            solo: false,
            order: 5,
        },
        "sub-bass": {
            id: "sub-bass",
            instrumentId: "sub-bass",
            name: "Sub Bass",
            kind: "bass",
            color: "#10b981",
            volume: DEFAULT_CHANNEL_VOLUME,
            pan: 0,
            reverbSend: 0,
            muted: false,
            solo: false,
            order: 6,
        },
    };
}

export function createDefaultPatterns(): Record<string, Pattern> {
    return {
        "pat-1": {
            id: "pat-1",
            name: "Pattern 1",
            color: "#8b5cf6",
            lengthSteps: 16,
            lockedByUserId: null,
            stepsByChannel: {
                kick: createEmptySteps(),
                snare: createEmptySteps(),
                hihat: createEmptySteps(),
                synth: createEmptySteps(),
                piano: createEmptySteps(),
                guitar: createEmptySteps(),
                "sub-bass": createEmptySteps(),
            },
            notesByChannel: {
                synth: [],
                piano: [],
                guitar: [],
                "sub-bass": [],
            },
            reverbByChannel: createDefaultReverbByChannel(),
            volumeByChannel: createDefaultVolumeByChannel(),
        },
    };
}

export function createDefaultSongClips(): SongClip[] {
    return [];
}

export function createDefaultTransport(): TransportState {
    return {
        isPlaying: false,
        bpm: 124,
        mode: "pattern",
        playbackMode: "pattern",
        currentStep: 0,
        currentBar: 0,
        songBar: 0,
        activePatternId: "pat-1",
        loopEnabled: true,
    };
}

export function createDefaultShaderUniforms(): ShaderUniforms {
    return {
        presetId: "prism-wave",
        intensity: 0.75,
        speed: 1.0,
        colorShift: 0.35,
        bassReactivity: 0.85,
        midReactivity: 0.6,
        trebleReactivity: 0.5,
    };
}

export function createDefaultRoomSnapshot(roomId = "default"): RoomSnapshot {
    return {
        roomId,
        songTitle: DEFAULT_SONG_TITLE,
        hostUserId: null,
        channels: createDefaultChannels(),
        patterns: createDefaultPatterns(),
        songClips: createDefaultSongClips(),
        transport: createDefaultTransport(),
        shaderUniforms: createDefaultShaderUniforms(),
        presence: [],
        chatMessages: [],
    };
}

export function getPatternDisplayName(pattern: Pick<Pattern, "id" | "name">): string {
    const trimmed = pattern.name?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : pattern.id;
}

export function getSongDisplayTitle(songTitle?: string | null): string {
    const trimmed = songTitle?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_SONG_TITLE;
}

export function normalizeRoomSnapshot(snapshot: RoomSnapshot): RoomSnapshot {
    const normalizedChannels: Record<string, Channel> = {};
    const channelEntries = Object.entries(snapshot.channels ?? {});

    channelEntries.forEach(([key, channel], index) => {
        const defaultOrderIdx = DEFAULT_CHANNEL_ORDER.indexOf(
            channel.id as (typeof DEFAULT_CHANNEL_ORDER)[number],
        );
        const rawVolume = typeof channel.volume === "number" && Number.isFinite(channel.volume)
            ? channel.volume
            : DEFAULT_CHANNEL_VOLUME;
        const clampedVolume = Math.max(0, Math.min(1, rawVolume));

        normalizedChannels[key] = {
            ...channel,
            instrumentId: channel.instrumentId ?? channel.id,
            volume: clampedVolume,
            order:
                typeof channel.order === "number" && Number.isFinite(channel.order)
                    ? channel.order
                    : defaultOrderIdx >= 0
                        ? defaultOrderIdx
                        : index,
        };
    });

    const normalizedPatterns: Record<string, Pattern> = {};
    for (const [patternId, pattern] of Object.entries(snapshot.patterns ?? {})) {
        const reverbByChannel: Record<string, number> = {
            ...(pattern.reverbByChannel ?? {}),
        };
        const volumeByChannel: Record<string, number> = {
            ...(pattern.volumeByChannel ?? {}),
        };

        for (const [channelId, channel] of Object.entries(normalizedChannels)) {
            const rawRev = reverbByChannel[channelId];
            reverbByChannel[channelId] =
                typeof rawRev === "number" && Number.isFinite(rawRev)
                    ? Math.max(0, Math.min(1, rawRev))
                    : 0;

            volumeByChannel[channelId] = resolveChannelPatternVolume(
                pattern,
                channel,
                DEFAULT_CHANNEL_VOLUME,
            );
        }

        normalizedPatterns[patternId] = {
            ...pattern,
            reverbByChannel,
            volumeByChannel,
        };
    }

    return {
        ...snapshot,
        songTitle: getSongDisplayTitle(snapshot.songTitle),
        channels: normalizedChannels,
        patterns: normalizedPatterns,
    };
}