import { describe, expect, it } from "vitest";
import { useJamStore } from "../useJamStore";

describe("useJamStore (Day 3 multi-pattern & song grid stubs)", () => {
  it("initializes transport playbackMode, songBar, and songClips defaults", () => {
    const state = useJamStore.getState();

    expect(state.transport.playbackMode).toBe("pattern");
    expect(state.transport.songBar).toBe(0);
    expect(Array.isArray(state.songClips)).toBe(true);
  });

  it.todo("creates a new pattern with empty steps and melodic notesByChannel and switches to it");
  it.todo("upserts and deletes SongClip entries and toggles transport.playbackMode");
  it.todo("resolves active pattern clips for the current bar in song playback mode");
});
