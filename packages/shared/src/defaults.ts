import type { Channel, Pattern, SongClip, Step, TransportState } from "./types/daw";
import type { RoomSnapshot } from "./types/realtime";
import type { ShaderUniforms } from "./types/shader";

export function createEmptySteps(length = 16): Step[] {
    return Array.from({ length }, (_, index) => ({
        index,
        active: false,
        velocity: 0.85,
    }));
}

export function createDefaultReverbByChannel(): Record<string, number> {
    return {
        kick: 0,
        snare: 0,
        hihat: 0,
        synth: 0,
        piano: 0,
        guitar: 0,
    };
}
export const DEFAULT_CHANNEL_ORDER = [
    "kick",
    "snare",
    "hihat",
    "synth",
    "piano",
    "guitar",
] as const;

export function createDefaultChannels(): Record<string, Channel> {
    return {
        kick: {
            id: "kick",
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
            },
            notesByChannel: {
                synth: [],
                piano: [],
                guitar: [],
            },
            reverbByChannel: createDefaultReverbByChannel(),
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