import { beforeEach, describe, expect, it } from "vitest";
import { useJamStore } from "@/store/useJamStore";

describe("useJamStore — Day 3 multi-pattern & song clips", () => {
    beforeEach(() => {
        useJamStore.setState((state) => ({
            patterns: state.patterns["pat-1"] ? { "pat-1": state.patterns["pat-1"] } : state.patterns,
            songClips: [],
            transport: {
                ...state.transport,
                isPlaying: false,
                mode: "pattern",
                playbackMode: "pattern",
                currentStep: 0,
                currentBar: 0,
                songBar: 0,
                activePatternId: "pat-1",
            },
        }));
    });

    it("creates a new pattern with empty steps and melodic note arrays, then selects it", () => {
        const store = useJamStore.getState();
        store.createPattern("Chorus");

        const nextState = useJamStore.getState();
        const createdPattern = Object.values(nextState.patterns).find(
            (p) => p.name === "Chorus",
        );

        expect(createdPattern).toBeDefined();
        expect(createdPattern?.id).not.toBe("pat-1");
        expect(createdPattern?.stepsByChannel.kick).toHaveLength(16);
        expect(createdPattern?.stepsByChannel.kick?.every((s) => !s.active)).toBe(true);
        expect(createdPattern?.notesByChannel.piano).toEqual([]);
        expect(nextState.transport.activePatternId).toBe(createdPattern?.id);
        expect(nextState.transport.currentStep).toBe(0);
    });

    it("switches active pattern via selectPattern when the pattern exists", () => {
        const store = useJamStore.getState();
        store.createPattern("Verse");
        const verseId = useJamStore.getState().transport.activePatternId;
        expect(verseId).not.toBeNull();
        if (!verseId) throw new Error("Expected activePatternId to be set");

        useJamStore.getState().selectPattern("pat-1");
        expect(useJamStore.getState().transport.activePatternId).toBe("pat-1");

        useJamStore.getState().selectPattern(verseId);
        expect(useJamStore.getState().transport.activePatternId).toBe(verseId);
    });

    it("upserts, updates, and deletes SongClip entries cleanly", () => {
        const store = useJamStore.getState();
        store.upsertSongClip({
            id: "clip-1",
            patternId: "pat-1",
            trackIndex: 0,
            startBar: 0,
            lengthBars: 2,
        });

        expect(useJamStore.getState().songClips).toHaveLength(1);
        expect(useJamStore.getState().songClips[0]?.lengthBars).toBe(2);

        // Update existing clip
        useJamStore.getState().upsertSongClip({
            id: "clip-1",
            patternId: "pat-1",
            trackIndex: 1,
            startBar: 2,
            lengthBars: 1,
        });

        expect(useJamStore.getState().songClips).toHaveLength(1);
        expect(useJamStore.getState().songClips[0]).toMatchObject({
            id: "clip-1",
            trackIndex: 1,
            startBar: 2,
            lengthBars: 1,
        });

        // Delete clip
        useJamStore.getState().deleteSongClip("clip-1");
        expect(useJamStore.getState().songClips).toHaveLength(0);
    });

    it("toggles playbackMode and resets currentStep and songBar", () => {
        useJamStore.setState((state) => ({
            transport: {
                ...state.transport,
                currentStep: 9,
                songBar: 3,
            },
        }));

        useJamStore.getState().setPlaybackMode("song");

        const updated = useJamStore.getState().transport;
        expect(updated.playbackMode).toBe("song");
        expect(updated.mode).toBe("song");
        expect(updated.currentStep).toBe(0);
        expect(updated.songBar).toBe(0);
    });
});