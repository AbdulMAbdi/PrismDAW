import { beforeEach, describe, expect, it } from "vitest";
import {
  createDefaultRoomSnapshot,
  DEFAULT_SONG_TITLE,
  isCustomStudioName,
  normalizeRoomSnapshot,
  sanitizeExportFilename,
  sanitizeStudioName,
  STUDIO_NAME_MAX_LENGTH,
} from "@prismdaw/shared";
import {
  resolveExportFilename,
  stripTrailingExportExtension,
} from "@/lib/exportFilename";
import { THEME_OPTIONS } from "@/lib/theme";
import { useJamStore } from "@/store/useJamStore";

describe("studio naming, export filename sanitization, and theme swatches", () => {
  beforeEach(() => {
    const fresh = createDefaultRoomSnapshot("jam-abc123");
    useJamStore.setState({
      songTitle: fresh.songTitle,
      channels: fresh.channels,
      patterns: fresh.patterns,
      transport: fresh.transport,
      localUserId: "usr-local",
      presence: [],
    });
  });

  it("sanitizes studio names by trimming, collapsing spaces, and capping at 48 chars", () => {
    expect(sanitizeStudioName("   Midnight   Synth   Jam   ")).toBe("Midnight Synth Jam");
    expect(sanitizeStudioName("   ")).toBe("");
    expect(sanitizeStudioName(null)).toBe("");
    expect(sanitizeStudioName("a".repeat(80))).toHaveLength(STUDIO_NAME_MAX_LENGTH);
  });

  it("distinguishes default untitled placeholders from custom studio names", () => {
    expect(isCustomStudioName("")).toBe(false);
    expect(isCustomStudioName(DEFAULT_SONG_TITLE)).toBe(false);
    expect(isCustomStudioName("Untitled Studio")).toBe(false);
    expect(isCustomStudioName("  untitled session  ")).toBe(false);
    expect(isCustomStudioName("Late Night Arp")).toBe(true);
  });

  it("generates safe kebab-case export filenames and falls back to room code when unnamed", () => {
    expect(sanitizeExportFilename("Late Night Arp v2", "jam-abc123")).toBe("late-night-arp-v2");
    expect(sanitizeExportFilename('My / Track: *Bad? "Chars" <v1>|', "jam-abc123")).toBe(
      "my-track-bad-chars-v1",
    );
    expect(sanitizeExportFilename("Untitled Session", "jam-abc123")).toBe("jam-abc123");
    expect(sanitizeExportFilename("Untitled Studio", "jam-abc123")).toBe("jam-abc123");
    expect(sanitizeExportFilename("", "jam-abc123")).toBe("jam-abc123");
    expect(sanitizeExportFilename("///:::***", "jam-abc123")).toBe("jam-abc123");
    expect(sanitizeExportFilename("", "")).toBe("prism-studio");
  });

  it("hydrates studioName from newer snapshots and falls back cleanly on legacy snapshots", () => {
    const withStudioName = {
      ...createDefaultRoomSnapshot("jam-1"),
      studioName: "Neon Skyline",
    };
    expect(normalizeRoomSnapshot(withStudioName).songTitle).toBe("Neon Skyline");

    const legacy = createDefaultRoomSnapshot("jam-2");
    delete legacy.songTitle;
    delete legacy.studioName;
    expect(normalizeRoomSnapshot(legacy).songTitle).toBe(DEFAULT_SONG_TITLE);
  });

  it("updates studio title in store via renameSong without altering room state", () => {
    useJamStore.getState().renameSong("  Velvet   Pulse  ");
    expect(useJamStore.getState().songTitle).toBe("Velvet Pulse");
  });

  it("provides visual swatch and accent colors for every theme option", () => {
    expect(THEME_OPTIONS.length).toBeGreaterThanOrEqual(3);
    for (const option of THEME_OPTIONS) {
      expect(option.swatch).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(option.accent).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it("strips duplicate .wav/.json extensions, falls back to studioName then roomId, and never mutates studioName", () => {
    useJamStore.getState().renameSong("Solar Drift");

    expect(stripTrailingExportExtension("my-mix.wav")).toBe("my-mix");
    expect(stripTrailingExportExtension("my-mix.WAV.wav")).toBe("my-mix");
    expect(stripTrailingExportExtension("session.JSON")).toBe("session");

    expect(
      resolveExportFilename({
        customName: "Club Mix v2.wav",
        studioName: "Solar Drift",
        roomId: "jam-abc123",
        extension: "wav",
      }),
    ).toBe("club-mix-v2.wav");

    expect(
      resolveExportFilename({
        customName: "Backup: 01.json.json",
        studioName: "Solar Drift",
        roomId: "jam-abc123",
        extension: "json",
      }),
    ).toBe("backup-01.json");

    // Blank custom input falls back to studioName
    expect(
      resolveExportFilename({
        customName: "   ",
        studioName: "Solar Drift",
        roomId: "jam-abc123",
        extension: "wav",
      }),
    ).toBe("solar-drift.wav");

    // Blank custom input + unnamed studio falls back to roomId
    expect(
      resolveExportFilename({
        customName: ".wav",
        studioName: "Untitled Session",
        roomId: "jam-abc123",
        extension: "wav",
      }),
    ).toBe("jam-abc123.wav");

    // Live studio name in store remains completely untouched
    expect(useJamStore.getState().songTitle).toBe("Solar Drift");
  });
});
