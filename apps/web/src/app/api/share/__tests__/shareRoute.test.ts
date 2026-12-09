import { describe, expect, it } from "vitest";
import {
  createDefaultPatterns,
  sanitizeSharedPreviewInput,
  SHARED_PREVIEW_DEFAULT_TITLE,
  SHARED_PREVIEW_MAX_BYTES,
} from "@prismdaw/shared";
import { POST as createShare } from "@/app/api/share/route";
import { GET as getShare } from "@/app/api/share/[id]/route";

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
});
