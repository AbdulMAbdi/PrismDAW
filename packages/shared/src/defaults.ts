import type {
    Channel,
    InstrumentPreset,
    Pattern,
    PianoNote,
    SongClip,
    Step,
    TransportState,
} from "./types/daw";
import type { RoomSnapshot } from "./types/realtime";
import {
    MIXER_INSERT_COUNT,
    MIXER_MAX_FX_SLOTS,
    type DelayDivision,
    type DelayPluginParams,
    type EqPluginParams,
    type LimiterPluginParams,
    type MixerEffectSlot,
    type MixerInsert,
    type MixerPluginParamsByType,
    type MixerPluginType,
    type MixerState,
    type PrismBeatLoopLength,
    type PrismBeatMode,
    type PrismBeatParams,
    type ReverbPluginParams,
    type SoftClipperPluginParams,
} from "./types/mixer";
import type { ShaderUniforms } from "./types/shader";
import {
    SHARED_PREVIEW_DEFAULT_TITLE,
    type CreateSharedPreviewRequest,
    type SharedPreviewSnapshot,
    type SharedPreviewThemeId,
} from "./types/share";

export const DEFAULT_SONG_TITLE = "Untitled Session";
export const DEFAULT_CHANNEL_VOLUME = 0.75;
export const PRODUCER_NAME_MIN_LENGTH = 2;
export const PRODUCER_NAME_MAX_LENGTH = 24;
const PRODUCER_NAME_PATTERN = /^[a-zA-Z0-9 _-]+$/;

export type ValidateProducerNameResult =
    | { valid: true; value: string }
    | { valid: false; error: string };

/**
 * Sanitizes and validates a producer handle:
 * - Trims leading/trailing whitespace and collapses consecutive spaces to one
 * - Requires 2..24 characters
 * - Allows only letters, numbers, spaces, hyphens, and underscores
 */
export function validateProducerName(raw: unknown): ValidateProducerNameResult {
    if (typeof raw !== "string") {
        return { valid: false, error: "Handle must be between 2 and 24 characters." };
    }

    const collapsed = raw.trim().replace(/\s+/g, " ");
    if (collapsed.length < PRODUCER_NAME_MIN_LENGTH) {
        return {
            valid: false,
            error: `Handle must be at least ${PRODUCER_NAME_MIN_LENGTH} characters.`,
        };
    }
    if (collapsed.length > PRODUCER_NAME_MAX_LENGTH) {
        return {
            valid: false,
            error: `Handle must be ${PRODUCER_NAME_MAX_LENGTH} characters or fewer.`,
        };
    }
    if (!PRODUCER_NAME_PATTERN.test(collapsed)) {
        return {
            valid: false,
            error: "Use only letters, numbers, spaces, hyphens, or underscores.",
        };
    }

    return { valid: true, value: collapsed };
}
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

export interface ClipboardPianoNote {
    midiOffset: number;
    stepOffset: number;
    durationSteps: number;
    velocity: number;
}

/**
 * Computes a clamped group (deltaMidi, deltaStep) for moving multiple selected notes
 * together so no note leaves [PIANO_ROLL_MIN_MIDI, PIANO_ROLL_MAX_MIDI] or [0, totalSteps].
 */
export function computeGroupMoveDelta(params: {
    notes: ReadonlyArray<Pick<PianoNote, "midi" | "startStep" | "durationSteps">>;
    totalSteps: number;
    snapStep: number;
    deltaPxX: number;
    deltaPxY: number;
    stepWidthPx: number;
    rowHeightPx: number;
}): { deltaMidi: number; deltaStep: number } {
    if (params.notes.length === 0) {
        return { deltaMidi: 0, deltaStep: 0 };
    }

    const safeSnap =
        Number.isFinite(params.snapStep) && params.snapStep > 0 ? params.snapStep : 1;
    const safeStepWidth = Math.max(1, params.stepWidthPx);
    const safeRowHeight = Math.max(1, params.rowHeightPx);

    const rawDeltaStep = roundStep(
        Math.round(params.deltaPxX / safeStepWidth / safeSnap) * safeSnap,
    );
    const rawDeltaMidi = -Math.round(params.deltaPxY / safeRowHeight);

    let minMidi = PIANO_ROLL_MAX_MIDI;
    let maxMidi = PIANO_ROLL_MIN_MIDI;
    let minStartStep = params.totalSteps;
    let maxEndStep = 0;

    for (const note of params.notes) {
        if (note.midi < minMidi) minMidi = note.midi;
        if (note.midi > maxMidi) maxMidi = note.midi;
        if (note.startStep < minStartStep) minStartStep = note.startStep;
        const endStep = roundStep(note.startStep + note.durationSteps);
        if (endStep > maxEndStep) maxEndStep = endStep;
    }

    const minAllowedDeltaMidi = PIANO_ROLL_MIN_MIDI - minMidi;
    const maxAllowedDeltaMidi = PIANO_ROLL_MAX_MIDI - maxMidi;
    const deltaMidi = Math.max(
        minAllowedDeltaMidi,
        Math.min(maxAllowedDeltaMidi, rawDeltaMidi),
    );

    const minAllowedDeltaStep = roundStep(-minStartStep);
    const maxAllowedDeltaStep = roundStep(Math.max(0, params.totalSteps - maxEndStep));
    const deltaStep = roundStep(
        Math.max(minAllowedDeltaStep, Math.min(maxAllowedDeltaStep, rawDeltaStep)),
    );

    return { deltaMidi, deltaStep };
}

/**
 * Returns IDs of notes intersecting a marquee selection rectangle in (midi, step) space.
 */
export function selectNotesInMarquee(
    notes: ReadonlyArray<Pick<PianoNote, "id" | "midi" | "startStep" | "durationSteps">>,
    box: { minMidi: number; maxMidi: number; minStep: number; maxStep: number },
): string[] {
    const lowMidi = Math.min(box.minMidi, box.maxMidi);
    const highMidi = Math.max(box.minMidi, box.maxMidi);
    const lowStep = Math.min(box.minStep, box.maxStep);
    const highStep = Math.max(box.minStep, box.maxStep);

    return notes
        .filter((note) => {
            if (note.midi < lowMidi || note.midi > highMidi) return false;
            const noteEnd = roundStep(note.startStep + note.durationSteps);
            if (lowStep === highStep) {
                return lowStep >= note.startStep && lowStep <= noteEnd;
            }
            return note.startStep < highStep && noteEnd > lowStep;
        })
        .map((note) => note.id);
}

/**
 * Copies selected notes into relative clipboard offsets anchored to the earliest note's
 * startStep and pitch.
 */
export function copyNotesToClipboard(
    notes: ReadonlyArray<Pick<PianoNote, "midi" | "startStep" | "durationSteps" | "velocity">>,
): ClipboardPianoNote[] {
    if (notes.length === 0) return [];
    const sorted = [...notes].sort(
        (a, b) => a.startStep - b.startStep || a.midi - b.midi,
    );
    const anchor = sorted[0]!;
    return sorted.map((note) => ({
        midiOffset: note.midi - anchor.midi,
        stepOffset: roundStep(note.startStep - anchor.startStep),
        durationSteps: roundStep(note.durationSteps),
        velocity: note.velocity,
    }));
}

/**
 * Materializes clipboard notes anchored at (anchorMidi, anchorStep), snapping the anchor
 * to snapStep and clamping every pasted note within valid MIDI and pattern step bounds.
 */
export function buildPastedNotes(params: {
    clipboard: readonly ClipboardPianoNote[];
    anchorMidi: number;
    anchorStep: number;
    totalSteps: number;
    snapStep: number;
}): Array<Omit<PianoNote, "id">> {
    if (params.clipboard.length === 0) return [];

    const safeSnap =
        Number.isFinite(params.snapStep) && params.snapStep > 0 ? params.snapStep : 1;
    const snappedAnchorStep = roundStep(
        Math.max(
            0,
            Math.min(
                roundStep(params.totalSteps - PIANO_ROLL_MIN_STEP_SIZE),
                Math.floor(Math.max(0, params.anchorStep) / safeSnap) * safeSnap,
            ),
        ),
    );
    const safeAnchorMidi = clampPianoMidi(params.anchorMidi);

    const results: Array<Omit<PianoNote, "id">> = [];
    for (const item of params.clipboard) {
        const rawStart = roundStep(snappedAnchorStep + item.stepOffset);
        if (rawStart >= params.totalSteps) continue;
        const timing = normalizePianoNoteTiming(rawStart, item.durationSteps, params.totalSteps);
        results.push({
            midi: clampPianoMidi(safeAnchorMidi + item.midiOffset),
            startStep: timing.startStep,
            durationSteps: timing.durationSteps,
            velocity: item.velocity,
        });
    }
    return results;
}

/**
 * Atomically transposes a group of selected notes by ±1 octave (±12 semitones).
 * Returns null (no-op) if ANY selected note would fall outside [PIANO_ROLL_MIN_MIDI, PIANO_ROLL_MAX_MIDI].
 */
export function shiftNotesByOctave<T extends Pick<PianoNote, "midi">>(
    notes: readonly T[],
    direction: 1 | -1,
): T[] | null {
    if (notes.length === 0) return null;
    const semitones = direction * 12;
    for (const note of notes) {
        const nextMidi = note.midi + semitones;
        if (nextMidi < PIANO_ROLL_MIN_MIDI || nextMidi > PIANO_ROLL_MAX_MIDI) {
            return null;
        }
    }
    return notes.map((note) => ({
        ...note,
        midi: note.midi + semitones,
    }));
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
    // Phase B: Expanded zero-latency procedural catalog
    { id: "crash-cymbal", label: "Crash Cymbal", kind: "percussion", category: "percussion", defaultColor: "#fef08a" },
    { id: "finger-snap", label: "Finger Snap", kind: "percussion", category: "percussion", defaultColor: "#fda4af" },
    { id: "conga-808", label: "808 Conga", kind: "percussion", category: "percussion", defaultColor: "#fb923c" },
    { id: "woodblock", label: "Woodblock", kind: "percussion", category: "percussion", defaultColor: "#d97706" },
    { id: "fm-marimba", label: "FM Marimba", kind: "melodic", category: "melodic", defaultColor: "#f59e0b" },
    { id: "lofi-keys", label: "Lo-Fi Keys", kind: "melodic", category: "melodic", defaultColor: "#93c5fd" },
    { id: "supersaw-lead", label: "Supersaw Lead", kind: "melodic", category: "melodic", defaultColor: "#f472b6" },
    { id: "synth-brass", label: "Synth Brass", kind: "melodic", category: "melodic", defaultColor: "#fbbf24" },
    { id: "fm-bell-pluck", label: "FM Bell Pluck", kind: "melodic", category: "melodic", defaultColor: "#67e8f9" },
    { id: "choir-pad", label: "Choir Pad", kind: "melodic", category: "melodic", defaultColor: "#c4b5fd" },
    { id: "glide-808", label: "Glide 808", kind: "bass", category: "melodic", defaultColor: "#34d399" },
    { id: "fm-slap-bass", label: "FM Slap Bass", kind: "bass", category: "melodic", defaultColor: "#f43f5e" },
    // Phase B: Sampled (smplr) instruments
    { id: "sampled-grand-piano", label: "Grand Piano", kind: "melodic", category: "melodic", defaultColor: "#38bdf8", engine: "sampled" },
    { id: "sampled-rhodes-ep", label: "Rhodes EP", kind: "melodic", category: "melodic", defaultColor: "#60a5fa", engine: "sampled" },
    { id: "sampled-wurlitzer-ep", label: "Wurlitzer EP", kind: "melodic", category: "melodic", defaultColor: "#818cf8", engine: "sampled" },
    { id: "sampled-warm-strings", label: "Warm Strings", kind: "melodic", category: "melodic", defaultColor: "#c084fc", engine: "sampled" },
    { id: "sampled-solo-cello", label: "Solo Cello", kind: "melodic", category: "melodic", defaultColor: "#a855f7", engine: "sampled" },
    { id: "sampled-brass-section", label: "Brass Section", kind: "melodic", category: "melodic", defaultColor: "#f59e0b", engine: "sampled" },
    { id: "sampled-flute", label: "Flute", kind: "melodic", category: "melodic", defaultColor: "#2dd4bf", engine: "sampled" },
    { id: "sampled-acoustic-steel", label: "Acoustic Steel Guitar", kind: "melodic", category: "melodic", defaultColor: "#fb923c", engine: "sampled" },
    { id: "sampled-jazz-guitar", label: "Jazz Guitar", kind: "melodic", category: "melodic", defaultColor: "#f97316", engine: "sampled" },
    { id: "sampled-harp", label: "Orchestral Harp", kind: "melodic", category: "melodic", defaultColor: "#fde047", engine: "sampled" },
    { id: "sampled-kick-808", label: "Sampled 808 Kick", kind: "percussion", category: "percussion", defaultColor: "#22d3ee", engine: "sampled" },
    { id: "sampled-snare-808", label: "Sampled 808 Snare", kind: "percussion", category: "percussion", defaultColor: "#f472b6", engine: "sampled" },
    { id: "sampled-hat-808", label: "Sampled 808 Hat", kind: "percussion", category: "percussion", defaultColor: "#facc15", engine: "sampled" },
    { id: "sampled-clap-808", label: "Sampled 808 Clap", kind: "percussion", category: "percussion", defaultColor: "#fb7185", engine: "sampled" },
];

const INSTRUMENT_PRESET_BY_ID: ReadonlyMap<string, InstrumentPreset> = new Map(
    INSTRUMENT_CATALOG.map((preset) => [preset.id, preset]),
);

export function getInstrumentPreset(instrumentId: string | undefined): InstrumentPreset | undefined {
    if (!instrumentId) return undefined;
    return INSTRUMENT_PRESET_BY_ID.get(instrumentId);
}

export function isSampledInstrumentId(instrumentId: string | undefined): boolean {
    if (!instrumentId) return false;
    return INSTRUMENT_PRESET_BY_ID.get(instrumentId)?.engine === "sampled";
}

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

export function cloneChannelMap(channels: Record<string, Channel>): Record<string, Channel> {
    const cloned: Record<string, Channel> = {};
    const sorted = Object.values(channels).sort((a, b) => {
        const orderA = typeof a.order === "number" && Number.isFinite(a.order) ? a.order : Number.MAX_SAFE_INTEGER;
        const orderB = typeof b.order === "number" && Number.isFinite(b.order) ? b.order : Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        return a.name.localeCompare(b.name);
    });

    sorted.forEach((channel, idx) => {
        cloned[channel.id] = {
            ...channel,
            instrumentId: channel.instrumentId ?? channel.id,
            order: idx,
            ...(channel.synthParams ? { synthParams: { ...channel.synthParams } } : {}),
        };
    });

    return cloned;
}

export function resolvePatternChannels(
    pattern: Pick<Pattern, "channels"> | undefined,
    fallbackChannels?: Record<string, Channel>,
): Record<string, Channel> {
    if (pattern?.channels && Object.keys(pattern.channels).length > 0) {
        return pattern.channels;
    }
    if (fallbackChannels && Object.keys(fallbackChannels).length > 0) {
        return fallbackChannels;
    }
    return createDefaultChannels();
}

export function createDefaultPatterns(): Record<string, Pattern> {
    return {
        "pat-1": {
            id: "pat-1",
            name: "Pattern 1",
            color: "#8b5cf6",
            lengthSteps: 16,
            lockedByUserId: null,
            channels: createDefaultChannels(),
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

export const STUDIO_NAME_MAX_LENGTH = 48;

export function sanitizeStudioName(raw: unknown): string {
    if (typeof raw !== "string") return "";
    return raw.trim().replace(/\s+/g, " ").slice(0, STUDIO_NAME_MAX_LENGTH).trim();
}

export function isCustomStudioName(name: string | null | undefined): boolean {
    const cleaned = sanitizeStudioName(name);
    if (!cleaned) return false;
    const lower = cleaned.toLowerCase();
    return lower !== DEFAULT_SONG_TITLE.toLowerCase() && lower !== "untitled studio";
}

function toSafeFilenameSlug(raw: string): string {
    return raw
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[/\\:*?"<>|]/g, " ")
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "");
}

export function sanitizeExportFilename(
    studioName: string | null | undefined,
    fallbackRoomCode: string,
): string {
    if (isCustomStudioName(studioName)) {
        const fromStudio = toSafeFilenameSlug(sanitizeStudioName(studioName));
        if (fromStudio.length > 0) {
            return fromStudio;
        }
    }
    const fromRoom = toSafeFilenameSlug(fallbackRoomCode ?? "");
    return fromRoom.length > 0 ? fromRoom : "prism-studio";
}

export function getSongDisplayTitle(songTitle?: string | null): string {
    const cleaned = sanitizeStudioName(songTitle);
    return cleaned.length > 0 ? cleaned : DEFAULT_SONG_TITLE;
}

function normalizeChannelRecord(
    rawChannels: Record<string, Channel> | undefined,
): Record<string, Channel> {
    const normalized: Record<string, Channel> = {};
    const entries = Object.entries(rawChannels ?? {});

    entries.forEach(([key, channel], index) => {
        if (!channel || typeof channel !== "object") return;
        const id = channel.id || key;
        const defaultOrderIdx = DEFAULT_CHANNEL_ORDER.indexOf(
            id as (typeof DEFAULT_CHANNEL_ORDER)[number],
        );
        const rawVolume =
            typeof channel.volume === "number" && Number.isFinite(channel.volume)
                ? channel.volume
                : DEFAULT_CHANNEL_VOLUME;
        const clampedVolume = Math.max(0, Math.min(1, rawVolume));
        const rawReverb =
            typeof channel.reverbSend === "number" && Number.isFinite(channel.reverbSend)
                ? channel.reverbSend
                : 0;
        const clampedReverb = Math.max(0, Math.min(1, rawReverb));

        normalized[id] = {
            ...channel,
            id,
            instrumentId: channel.instrumentId ?? id,
            volume: clampedVolume,
            reverbSend: clampedReverb,
            order:
                typeof channel.order === "number" && Number.isFinite(channel.order)
                    ? channel.order
                    : defaultOrderIdx >= 0
                        ? defaultOrderIdx
                        : index,
            ...(channel.synthParams ? { synthParams: { ...channel.synthParams } } : {}),
        };
    });

    return normalized;
}

export function normalizeRoomSnapshot(snapshot: RoomSnapshot): RoomSnapshot {
    const rawGlobal = normalizeChannelRecord(snapshot.channels);
    const fallbackGlobalChannels =
        Object.keys(rawGlobal).length > 0 ? rawGlobal : createDefaultChannels();

    const normalizedPatterns: Record<string, Pattern> = {};
    for (const [patternId, pattern] of Object.entries(snapshot.patterns ?? {})) {
        const rawPatternChannels =
            pattern.channels && Object.keys(pattern.channels).length > 0
                ? normalizeChannelRecord(pattern.channels)
                : cloneChannelMap(fallbackGlobalChannels);

        const lengthSteps =
            typeof pattern.lengthSteps === "number" && Number.isFinite(pattern.lengthSteps)
                ? Math.max(16, Math.round(pattern.lengthSteps))
                : 16;

        const stepsByChannel: Record<string, Step[]> = {};
        const notesByChannel: Record<string, PianoNote[]> = {};
        const reverbByChannel: Record<string, number> = {};
        const volumeByChannel: Record<string, number> = {};
        const syncedPatternChannels: Record<string, Channel> = {};

        for (const [channelId, channel] of Object.entries(rawPatternChannels)) {
            const existingSteps = pattern.stepsByChannel?.[channelId];
            if (existingSteps && existingSteps.length === lengthSteps) {
                stepsByChannel[channelId] = existingSteps;
            } else if (existingSteps && existingSteps.length > lengthSteps) {
                stepsByChannel[channelId] = existingSteps.slice(0, lengthSteps);
            } else {
                const base = existingSteps ?? [];
                const extra = Array.from(
                    { length: Math.max(0, lengthSteps - base.length) },
                    (_, idx) => ({
                        index: base.length + idx,
                        active: false,
                        velocity: 0.85,
                    }),
                );
                stepsByChannel[channelId] = [...base, ...extra];
            }

            if (Array.isArray(pattern.notesByChannel?.[channelId])) {
                notesByChannel[channelId] = pattern.notesByChannel[channelId]!;
            } else if (isMelodicChannel(channel)) {
                notesByChannel[channelId] = [];
            }

            const rawRev = pattern.reverbByChannel?.[channelId];
            const clampedRev =
                typeof rawRev === "number" && Number.isFinite(rawRev)
                    ? Math.max(0, Math.min(1, rawRev))
                    : 0;
            reverbByChannel[channelId] = clampedRev;

            const resolvedVol = resolveChannelPatternVolume(
                pattern,
                channel,
                DEFAULT_CHANNEL_VOLUME,
            );
            volumeByChannel[channelId] = resolvedVol;

            syncedPatternChannels[channelId] = channel;
        }

        normalizedPatterns[patternId] = {
            ...pattern,
            lengthSteps,
            channels: syncedPatternChannels,
            stepsByChannel,
            notesByChannel,
            reverbByChannel,
            volumeByChannel,
        };
    }

    const activePatternId = snapshot.transport?.activePatternId;
    const activePattern =
        (activePatternId ? normalizedPatterns[activePatternId] : undefined) ??
        Object.values(normalizedPatterns)[0];
    const topLevelChannels = activePattern?.channels
        ? cloneChannelMap(activePattern.channels)
        : fallbackGlobalChannels;

    return {
        ...snapshot,
        songTitle: getSongDisplayTitle(snapshot.studioName ?? snapshot.songTitle),
        channels: topLevelChannels,
        patterns: normalizedPatterns,
        ...(snapshot.mixer ? { mixer: normalizeMixerState(snapshot.mixer) } : {}),
    };
}

function clampMixerNum(value: unknown, min: number, max: number, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value)
        ? Math.max(min, Math.min(max, value))
        : fallback;
}

export function clampMixerTrack(raw: unknown): number {
    if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
    return Math.max(0, Math.min(MIXER_INSERT_COUNT, Math.round(raw)));
}

const VALID_DELAY_DIVISIONS = new Set<DelayDivision>(["1/4", "1/8", "1/8D", "1/16"]);
const VALID_PRISMBEAT_MODES = new Set<PrismBeatMode>([
    "halftime",
    "reverse",
    "stutter",
    "pump",
    "gate",
    "tapestop",
]);
const VALID_PRISMBEAT_LOOPS = new Set<PrismBeatLoopLength>(["1/2", "1", "2"]);

export function prismBeatLoopLengthToBeats(loopLength: PrismBeatLoopLength): number {
    switch (loopLength) {
        case "1/2":
            return 2;
        case "2":
            return 8;
        case "1":
        default:
            return 4;
    }
}

export function hasEnabledPrismBeatEffect(mixer?: MixerState | null): boolean {
    if (!mixer?.inserts) return false;
    for (const insert of Object.values(mixer.inserts)) {
        if (!insert?.effects) continue;
        if (insert.effects.some((fx) => fx.enabled && fx.type === "prismbeat")) {
            return true;
        }
    }
    return false;
}

export function createDefaultPluginParams<T extends MixerPluginType>(
    type: T,
): MixerPluginParamsByType[T] {
    switch (type) {
        case "eq":
            return {
                lowGainDb: 0,
                midFreqHz: 1000,
                midGainDb: 0,
                highGainDb: 0,
            } as MixerPluginParamsByType[T];
        case "limiter":
            return {
                thresholdDb: -12,
                ratio: 4,
                releaseSec: 0.15,
                makeupGainDb: 0,
            } as MixerPluginParamsByType[T];
        case "delay":
            return {
                division: "1/8",
                feedback: 0.35,
                toneHz: 4200,
                mix: 0.25,
            } as MixerPluginParamsByType[T];
        case "reverb":
            return {
                lowCutHz: 180,
                mix: 0.28,
            } as MixerPluginParamsByType[T];
        case "softclipper":
            return {
                drive: 2.5,
                clipAmount: 0.55,
                outputGain: 0.9,
            } as MixerPluginParamsByType[T];
        case "prismbeat":
            return {
                mode: "halftime",
                mix: 1.0,
                loopLength: "1",
                smooth: 0.15,
            } as MixerPluginParamsByType[T];
    }
}

export function createMixerEffectSlot(type: MixerPluginType, id: string): MixerEffectSlot {
    switch (type) {
        case "eq":
            return { id, type: "eq", enabled: true, params: createDefaultPluginParams("eq") };
        case "limiter":
            return { id, type: "limiter", enabled: true, params: createDefaultPluginParams("limiter") };
        case "delay":
            return { id, type: "delay", enabled: true, params: createDefaultPluginParams("delay") };
        case "reverb":
            return { id, type: "reverb", enabled: true, params: createDefaultPluginParams("reverb") };
        case "softclipper":
            return {
                id,
                type: "softclipper",
                enabled: true,
                params: createDefaultPluginParams("softclipper"),
            };
        case "prismbeat":
            return {
                id,
                type: "prismbeat",
                enabled: true,
                params: createDefaultPluginParams("prismbeat"),
            };
    }
}

export function normalizeMixerEffectSlot(raw: unknown, fallbackId: string): MixerEffectSlot | null {
    if (!raw || typeof raw !== "object") return null;
    const candidate = raw as Partial<MixerEffectSlot> & { params?: Record<string, unknown> };
    const id =
        typeof candidate.id === "string" && candidate.id.trim().length > 0
            ? candidate.id.trim().slice(0, 48)
            : fallbackId;
    const enabled = typeof candidate.enabled === "boolean" ? candidate.enabled : true;
    const p: Record<string, unknown> =
        candidate.params && typeof candidate.params === "object"
            ? (candidate.params as Record<string, unknown>)
            : {};

    switch (candidate.type) {
        case "eq": {
            const defaults = createDefaultPluginParams("eq");
            const params: EqPluginParams = {
                lowGainDb: clampMixerNum(p.lowGainDb, -12, 12, defaults.lowGainDb),
                midFreqHz: clampMixerNum(p.midFreqHz, 250, 4000, defaults.midFreqHz),
                midGainDb: clampMixerNum(p.midGainDb, -12, 12, defaults.midGainDb),
                highGainDb: clampMixerNum(p.highGainDb, -12, 12, defaults.highGainDb),
            };
            return { id, type: "eq", enabled, params };
        }
        case "limiter": {
            const defaults = createDefaultPluginParams("limiter");
            const params: LimiterPluginParams = {
                thresholdDb: clampMixerNum(p.thresholdDb, -36, 0, defaults.thresholdDb),
                ratio: clampMixerNum(p.ratio, 1, 20, defaults.ratio),
                releaseSec: clampMixerNum(p.releaseSec, 0.02, 1, defaults.releaseSec),
                makeupGainDb: clampMixerNum(p.makeupGainDb, -6, 18, defaults.makeupGainDb),
            };
            return { id, type: "limiter", enabled, params };
        }
        case "delay": {
            const defaults = createDefaultPluginParams("delay");
            const rawDiv = typeof p.division === "string" ? (p.division as DelayDivision) : defaults.division;
            const params: DelayPluginParams = {
                division: VALID_DELAY_DIVISIONS.has(rawDiv) ? rawDiv : defaults.division,
                feedback: clampMixerNum(p.feedback, 0, 0.85, defaults.feedback),
                toneHz: clampMixerNum(p.toneHz, 400, 12000, defaults.toneHz),
                mix: clampMixerNum(p.mix, 0, 1, defaults.mix),
            };
            return { id, type: "delay", enabled, params };
        }
        case "reverb": {
            const defaults = createDefaultPluginParams("reverb");
            const params: ReverbPluginParams = {
                lowCutHz: clampMixerNum(p.lowCutHz, 60, 1200, defaults.lowCutHz),
                mix: clampMixerNum(p.mix, 0, 1, defaults.mix),
            };
            return { id, type: "reverb", enabled, params };
        }
        case "softclipper": {
            const defaults = createDefaultPluginParams("softclipper");
            const params: SoftClipperPluginParams = {
                drive: clampMixerNum(p.drive, 1, 10, defaults.drive),
                clipAmount: clampMixerNum(p.clipAmount, 0, 1, defaults.clipAmount),
                outputGain: clampMixerNum(p.outputGain, 0.25, 1.5, defaults.outputGain),
            };
            return { id, type: "softclipper", enabled, params };
        }
        case "prismbeat": {
            const defaults = createDefaultPluginParams("prismbeat");
            const rawMode = typeof p.mode === "string" ? (p.mode as PrismBeatMode) : defaults.mode;
            const rawLoop =
                typeof p.loopLength === "string"
                    ? (p.loopLength as PrismBeatLoopLength)
                    : defaults.loopLength;
            const params: PrismBeatParams = {
                mode: VALID_PRISMBEAT_MODES.has(rawMode) ? rawMode : defaults.mode,
                mix: clampMixerNum(p.mix, 0, 1, defaults.mix),
                loopLength: VALID_PRISMBEAT_LOOPS.has(rawLoop) ? rawLoop : defaults.loopLength,
                smooth: clampMixerNum(p.smooth, 0, 1, defaults.smooth),
            };
            return { id, type: "prismbeat", enabled, params };
        }
        default:
            return null;
    }
}

export function createDefaultMixerInsert(id: number): MixerInsert {
    const safeId = clampMixerTrack(id);
    return {
        id: safeId,
        name: safeId === 0 ? "Master" : `Insert ${safeId}`,
        volume: 1.0,
        pan: 0,
        muted: false,
        solo: false,
        effects: [],
    };
}

export function createDefaultMixerState(): MixerState {
    const inserts: Record<number, MixerInsert> = {};
    for (let id = 0; id <= MIXER_INSERT_COUNT; id += 1) {
        inserts[id] = createDefaultMixerInsert(id);
    }
    return { inserts };
}

export function normalizeMixerState(raw?: MixerState | null): MixerState {
    const defaults = createDefaultMixerState();
    if (!raw || typeof raw !== "object" || !raw.inserts || typeof raw.inserts !== "object") {
        return defaults;
    }

    const rawInserts = raw.inserts as Record<string | number, Partial<MixerInsert> | undefined>;
    for (let id = 0; id <= MIXER_INSERT_COUNT; id += 1) {
        const candidate = rawInserts[id] ?? rawInserts[String(id)];
        if (!candidate || typeof candidate !== "object") continue;

        const base = defaults.inserts[id]!;
        const rawName = typeof candidate.name === "string" ? candidate.name.trim().slice(0, 24) : "";
        const rawEffects = Array.isArray(candidate.effects) ? candidate.effects : [];
        const effects: MixerEffectSlot[] = [];

        for (let i = 0; i < rawEffects.length && effects.length < MIXER_MAX_FX_SLOTS; i += 1) {
            const normalized = normalizeMixerEffectSlot(rawEffects[i], `fx-${id}-${i + 1}`);
            if (normalized) {
                effects.push(normalized);
            }
        }

        defaults.inserts[id] = {
            id,
            name: rawName.length > 0 ? rawName : base.name,
            volume: clampMixerNum(candidate.volume, 0, 1.25, 1.0),
            pan: clampMixerNum(candidate.pan, -1, 1, 0),
            muted: Boolean(candidate.muted),
            solo: id === 0 ? false : Boolean(candidate.solo),
            effects,
        };
    }

    return defaults;
}

const VALID_SHARE_THEMES = new Set<SharedPreviewThemeId>([
    "obsidian",
    "daylight",
    "analog",
    "midnight",
]);

const SAFE_STUDIO_INVITE_PATH_PATTERN = /^\/studio\/[a-zA-Z0-9_-]{1,64}(?:\?role=(?:performer|spectator))?$/;
const SAFE_STUDIO_INVITE_ORIGIN_PATTERN = /^https?:\/\/[^/\s]+(\/studio\/[a-zA-Z0-9_-]{1,64}(?:\?role=(?:performer|spectator))?)$/;

export function sanitizeStudioInviteUrl(raw: unknown): string | undefined {
    if (typeof raw !== "string") return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (SAFE_STUDIO_INVITE_PATH_PATTERN.test(trimmed)) {
        return trimmed;
    }
    const originMatch = SAFE_STUDIO_INVITE_ORIGIN_PATTERN.exec(trimmed);
    if (originMatch?.[1] && SAFE_STUDIO_INVITE_PATH_PATTERN.test(originMatch[1])) {
        return originMatch[1];
    }
    return undefined;
}

export type SanitizeSharedPreviewResult =
    | { ok: true; snapshot: SharedPreviewSnapshot }
    | { ok: false; error: string };

export function sanitizeSharedPreviewInput(
    rawInput: unknown,
    id: string,
    createdAt = new Date().toISOString(),
): SanitizeSharedPreviewResult {
    if (!rawInput || typeof rawInput !== "object") {
        return { ok: false, error: "Invalid preview payload." };
    }

    const input = rawInput as Partial<CreateSharedPreviewRequest>;
    if (!input.patterns || typeof input.patterns !== "object" || Object.keys(input.patterns).length === 0) {
        return { ok: false, error: "At least one pattern is required to create a preview." };
    }

    const rawBpm = typeof input.bpm === "number" && Number.isFinite(input.bpm) ? input.bpm : 124;
    const bpm = Math.max(40, Math.min(240, Math.round(rawBpm)));

    const defaultShader = createDefaultShaderUniforms();
    const shaderUniforms: ShaderUniforms = {
        ...defaultShader,
        ...(input.shaderUniforms && typeof input.shaderUniforms === "object"
            ? input.shaderUniforms
            : {}),
    };

    // Normalize patterns & per-pattern channels through normalizeRoomSnapshot
    const tempNormalized = normalizeRoomSnapshot({
        roomId: `share-${id}`,
        songTitle: input.studioName,
        channels: {},
        patterns: input.patterns,
        songClips: [],
        transport: {
            ...createDefaultTransport(),
            bpm,
            activePatternId: Object.keys(input.patterns)[0] ?? null,
        },
        shaderUniforms,
        presence: [],
        chatMessages: [],
    });

    // Strip any Minimal Booth clips and keep only valid pattern clips
    const rawGrid = Array.isArray(input.songGrid) ? input.songGrid : [];
    const songGrid: SongClip[] = [];
    for (const clip of rawGrid) {
        if (!clip || typeof clip !== "object") continue;
        if (clip.kind === "booth" || !clip.patternId) continue;
        if (!tempNormalized.patterns[clip.patternId]) continue;

        const startBar =
            typeof clip.startBar === "number" && Number.isFinite(clip.startBar)
                ? Math.max(0, Math.floor(clip.startBar))
                : 0;
        const lengthBars =
            typeof clip.lengthBars === "number" && Number.isFinite(clip.lengthBars)
                ? Math.max(1, Math.min(64, Math.floor(clip.lengthBars)))
                : 1;
        const trackIndex =
            typeof clip.trackIndex === "number" && Number.isFinite(clip.trackIndex)
                ? Math.max(0, Math.min(15, Math.floor(clip.trackIndex)))
                : 0;

        songGrid.push({
            id: typeof clip.id === "string" && clip.id.trim() ? clip.id.trim() : `clip-${songGrid.length + 1}`,
            kind: "pattern",
            patternId: clip.patternId,
            trackIndex,
            startBar,
            lengthBars,
        });
    }

    const firstPattern = Object.values(tempNormalized.patterns)[0];
    const fallbackBars = Math.max(1, Math.ceil((firstPattern?.lengthSteps ?? 16) / 16));
    const totalBars =
        songGrid.length > 0
            ? Math.max(...songGrid.map((c) => c.startBar + c.lengthBars))
            : fallbackBars;

    const studioName = isCustomStudioName(input.studioName)
        ? sanitizeStudioName(input.studioName)
        : SHARED_PREVIEW_DEFAULT_TITLE;

    const validatedCreator = validateProducerName(input.creatorName);
    const creatorName = validatedCreator.valid ? validatedCreator.value : "Producer";

    const rawTheme = typeof input.theme === "string" ? input.theme.trim().toLowerCase() : "";
    const theme: SharedPreviewThemeId = VALID_SHARE_THEMES.has(rawTheme as SharedPreviewThemeId)
        ? (rawTheme as SharedPreviewThemeId)
        : "obsidian";

    const studioInviteUrl =
        input.includeStudioInvite === true
            ? sanitizeStudioInviteUrl(input.studioInviteUrl)
            : undefined;

    const snapshot: SharedPreviewSnapshot = {
        id,
        createdAt,
        studioName,
        creatorName,
        theme,
        bpm,
        patterns: tempNormalized.patterns,
        songGrid,
        totalBars,
        shaderUniforms,
        ...(input.mixer ? { mixer: normalizeMixerState(input.mixer) } : {}),
        allowExport: Boolean(input.allowExport),
        ...(studioInviteUrl ? { studioInviteUrl } : {}),
    };

    return { ok: true, snapshot };
}

/**
 * Converts a SharedPreviewSnapshot into a standard Prism RoomSnapshot suitable
 * for OfflineAudioContext .wav rendering and .json session re-import.
 */
export function sharedPreviewToRoomSnapshot(snapshot: SharedPreviewSnapshot): RoomSnapshot {
    const firstPattern = Object.values(snapshot.patterns)[0];
    const activePatternId = firstPattern?.id ?? null;
    const channels = firstPattern
        ? cloneChannelMap(resolvePatternChannels(firstPattern))
        : createDefaultChannels();

    return normalizeRoomSnapshot({
        roomId: `prism-preview-${snapshot.id}`,
        songTitle: snapshot.studioName,
        studioName: snapshot.studioName,
        hostUserId: null,
        channels,
        patterns: snapshot.patterns,
        songClips: snapshot.songGrid,
        transport: {
            ...createDefaultTransport(),
            bpm: snapshot.bpm,
            mode: snapshot.songGrid.length > 0 ? "song" : "pattern",
            playbackMode: snapshot.songGrid.length > 0 ? "song" : "pattern",
            activePatternId,
        },
        shaderUniforms: snapshot.shaderUniforms,
        ...(snapshot.mixer ? { mixer: normalizeMixerState(snapshot.mixer) } : {}),
        presence: [],
        chatMessages: [],
    });
}