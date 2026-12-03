import { describe, expect, it } from "vitest";
import { isDatabaseConfigured } from "../client";

describe("Cold Persistence & /api/projects (Phase 5)", () => {
  it("exposes isDatabaseConfigured helper", () => {
    expect(typeof isDatabaseConfigured()).toBe("boolean");
  });

  it.todo("lists SavedProjectSummary items filtered by roomId in GET /api/projects");
  it.todo("validates and persists RoomSnapshot JSONB in POST /api/projects");
  it.todo("loads a full SavedProjectRecord by projectId in GET /api/projects/[projectId]");
  it.todo("deletes a saved project and enforces room permissions in DELETE /api/projects/[projectId]");
});
