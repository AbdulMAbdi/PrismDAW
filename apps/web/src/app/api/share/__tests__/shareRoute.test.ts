import { describe, expect, it } from "vitest";
import {
  createDefaultPatterns,
  createDefaultShaderUniforms,
  sanitizeExportFilename,
  sanitizeSharedPreviewInput,
  SHARED_PREVIEW_DEFAULT_TITLE,
  SHARED_PREVIEW_MAX_BYTES,
  sharedPreviewToRoomSnapshot,
  type SharedPreviewSnapshot,
} from "@prismdaw/shared";
import { POST as createShare } from "@/app/api/share/route";
import { GET as getShare } from "@/app/api/share/[id]/route";
import { getSharedPreview, saveSharedPreview } from "@/lib/shareStorage";

describe("shared preview sanitization and /api/share endpoints", () => {
  it("strips Minimal Booth clips and omits studioInviteUrl unless explicitly enabled", () => {
    const patterns = createDefaultPatterns();
    const res = sanitizeSharedPreviewInput(
      {
        studioName: "Untitled Session",
        creatorName: "  DJ   Nova  ",
        theme: "midnight",
        bpm: 999,
        patterns,
        songGrid: [
          {
            id: "clip-pat-1",
            kind: "pattern",
            patternId: "pat-1",
            trackIndex: 0,
            startBar: 0,
            lengthBars: 2,
          },
          {
            id: "clip-booth-1",
            kind: "booth",
            boothClipId: "booth-take-1",
            trackIndex: 1,
            startBar: 0,
            lengthBars: 2,
          },
          {
            id: "clip-orphan",
            kind: "pattern",
            patternId: "pat-does-not-exist",
            trackIndex: 0,
            startBar: 2,
            lengthBars: 2,
          },
        ],
        includeStudioInvite: false,
        studioInviteUrl: "/studio/jam-secret",
      },
      "abc1234567",
      "2026-12-08T00:00:00.000Z",
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.snapshot.studioName).toBe(SHARED_PREVIEW_DEFAULT_TITLE);
    expect(res.snapshot.creatorName).toBe("DJ Nova");
    expect(res.snapshot.theme).toBe("midnight");
    expect(res.snapshot.bpm).toBe(240);
    expect(res.snapshot.songGrid).toHaveLength(1);
    expect(res.snapshot.songGrid[0]?.id).toBe("clip-pat-1");
    expect(res.snapshot.totalBars).toBe(2);
    expect(res.snapshot.studioInviteUrl).toBeUndefined();
  });

  it("includes studioInviteUrl only when enabled and safe, rejecting external URLs", () => {
    const patterns = createDefaultPatterns();

    const allowed = sanitizeSharedPreviewInput(
      {
        studioName: "Neon Skyline",
        creatorName: "PrismHost",
        theme: "analog",
        bpm: 128,
        patterns,
        songGrid: [],
        includeStudioInvite: true,
        studioInviteUrl: "/studio/jam-123456",
      },
      "share12345",
    );
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.snapshot.studioInviteUrl).toBe("/studio/jam-123456");
      expect(allowed.snapshot.studioName).toBe("Neon Skyline");
    }

    const unsafe = sanitizeSharedPreviewInput(
      {
        studioName: "Bad Link Test",
        creatorName: "PrismHost",
        theme: "obsidian",
        bpm: 120,
        patterns,
        songGrid: [],
        includeStudioInvite: true,
        studioInviteUrl: "https://evil.example.com/phish",
      },
      "share99999",
    );
    expect(unsafe.ok).toBe(true);
    if (unsafe.ok) {
      expect(unsafe.snapshot.studioInviteUrl).toBeUndefined();
    }
  });

  it("round-trips POST /api/share and GET /api/share/[id], enforcing 256 KB limit and 404 on unknown IDs", async () => {
    // 1. Oversized payload -> 413
    const hugeBody = "x".repeat(SHARED_PREVIEW_MAX_BYTES + 128);
    const oversizedRes = await createShare(
      new Request("http://localhost:3000/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: hugeBody,
      }),
    );
    expect(oversizedRes.status).toBe(413);

    // 2. Valid create -> 201
    const patterns = createDefaultPatterns();
    const createRes = await createShare(
      new Request("http://localhost:3000/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studioName: "Midnight Groove",
          creatorName: "Producer-42",
          theme: "obsidian",
          bpm: 124,
          patterns,
          songGrid: [
            {
              id: "c1",
              kind: "pattern",
              patternId: "pat-1",
              trackIndex: 0,
              startBar: 0,
              lengthBars: 2,
            },
          ],
          includeStudioInvite: false,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      url: string;
      snapshot: { studioName: string; studioInviteUrl?: string };
    };
    expect(created.id).toMatch(/^[a-zA-Z0-9_-]{6,32}$/);
    expect(created.url).toBe(`/share/${created.id}`);
    expect(created.snapshot.studioName).toBe("Midnight Groove");
    expect(created.snapshot.studioInviteUrl).toBeUndefined();

    // 3. Fetch created snapshot -> 200
    const fetchRes = await getShare(new Request(`http://localhost:3000/api/share/${created.id}`), {
      params: Promise.resolve({ id: created.id }),
    });
    expect(fetchRes.status).toBe(200);
    const fetched = (await fetchRes.json()) as { snapshot: { id: string; studioName: string } };
    expect(fetched.snapshot.id).toBe(created.id);
    expect(fetched.snapshot.studioName).toBe("Midnight Groove");

    // 4. Unknown ID -> 404
    const missingRes = await getShare(new Request("http://localhost:3000/api/share/doesnotexist"), {
      params: Promise.resolve({ id: "doesnotexist" }),
    });
    expect(missingRes.status).toBe(404);
  });

  it("defaults allowExport to false on creation and legacy loads, persists true when opted in, and builds clean export filenames", async () => {
    const patterns = createDefaultPatterns();

    // Creation with allowExport omitted -> false
    const defaultSanitized = sanitizeSharedPreviewInput(
      {
        studioName: "Untitled Studio",
        creatorName: "Producer",
        theme: "obsidian",
        bpm: 120,
        patterns,
        songGrid: [],
      },
      "legacy1234",
    );
    expect(defaultSanitized.ok).toBe(true);
    if (defaultSanitized.ok) {
      expect(defaultSanitized.snapshot.allowExport).toBe(false);
    }

    // Legacy stored snapshot missing allowExport field -> defaults to false on load
    const legacySnapshot: SharedPreviewSnapshot = {
      id: "legacy9876",
      createdAt: "2026-12-08T00:00:00.000Z",
      studioName: "Old Beat",
      creatorName: "Producer",
      theme: "analog",
      bpm: 118,
      patterns,
      songGrid: [],
      totalBars: 1,
      shaderUniforms: createDefaultShaderUniforms(),
    };
    await saveSharedPreview(legacySnapshot);
    const loadedLegacy = await getSharedPreview("legacy9876");
    expect(loadedLegacy?.allowExport).toBe(false);

    // Creation with allowExport: true -> persisted & returned as true
    const createRes = await createShare(
      new Request("http://localhost:3000/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studioName: "Sunset Tape v2",
          creatorName: "Producer",
          theme: "analog",
          bpm: 126,
          patterns,
          songGrid: [],
          allowExport: true,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      snapshot: SharedPreviewSnapshot;
    };
    expect(created.snapshot.allowExport).toBe(true);

    // Export filenames & RoomSnapshot conversion for .wav / .json
    const customBase = sanitizeExportFilename(
      created.snapshot.studioName,
      `prism-preview-${created.id}`,
    );
    expect(`${customBase}.wav`).toBe("sunset-tape-v2.wav");
    expect(`${customBase}.json`).toBe("sunset-tape-v2.json");

    const unnamedBase = sanitizeExportFilename("Untitled Studio", `prism-preview-${created.id}`);
    expect(`${unnamedBase}.wav`).toBe(`prism-preview-${created.id}.wav`);

    const roomSnap = sharedPreviewToRoomSnapshot(created.snapshot);
    expect(roomSnap.songTitle).toBe("Sunset Tape v2");
    expect(roomSnap.transport.bpm).toBe(126);
    expect(Object.keys(roomSnap.patterns)).toContain("pat-1");
  });
});
