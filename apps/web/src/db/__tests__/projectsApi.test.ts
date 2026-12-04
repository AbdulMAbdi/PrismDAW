import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultRoomSnapshot } from "@prismdaw/shared";
import type { SavedProjectRecord, SavedProjectSummary } from "@prismdaw/shared";

const mockGetPersistenceClient = vi.fn();

vi.mock("@/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db/client")>();
  return {
    ...actual,
    getPersistenceClient: () => mockGetPersistenceClient(),
  };
});

import { getRequiredDatabaseUrl, isDatabaseConfigured } from "@/db/client";
import { GET as listProjectsHandler, POST as createProjectHandler } from "@/app/api/projects/route";
import {
  GET as getProjectHandler,
  DELETE as deleteProjectHandler,
} from "@/app/api/projects/[projectId]/route";

const VALID_PROJECT_UUID = "550e8400-e29b-41d4-a716-446655440000";

function createMockDbRow(overrides?: Partial<{
  id: string;
  roomId: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}>) {
  const roomId = overrides?.roomId ?? "jam-428f1d";
  return {
    id: overrides?.id ?? VALID_PROJECT_UUID,
    roomId,
    name: overrides?.name ?? "Late Night Arp v1",
    snapshot: createDefaultRoomSnapshot(roomId),
    createdAt: overrides?.createdAt ?? new Date("2026-12-04T04:00:00.000Z"),
    updatedAt: overrides?.updatedAt ?? new Date("2026-12-04T04:15:00.000Z"),
  };
}

describe("Cold Persistence & /api/projects (Phase 5)", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  describe("client.ts helpers", () => {
    it("exposes isDatabaseConfigured helper", () => {
      delete process.env.DATABASE_URL;
      expect(isDatabaseConfigured()).toBe(false);

      process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/prismdaw";
      expect(isDatabaseConfigured()).toBe(true);
    });

    it("enforces sslmode=require for non-local hosts and validates DATABASE_URL", () => {
      process.env.DATABASE_URL =
        "postgres://user:pass@ep-cool-db.us-east-2.aws.neon.tech/prismdaw";
      expect(getRequiredDatabaseUrl()).toContain("sslmode=require");

      process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/prismdaw";
      expect(getRequiredDatabaseUrl()).not.toContain("sslmode=require");

      process.env.DATABASE_URL = "not-a-valid-url";
      expect(() => getRequiredDatabaseUrl()).toThrow(/not a valid connection string/i);
    });
  });

  describe("GET /api/projects", () => {
    it("lists SavedProjectSummary items filtered by roomId", async () => {
      const row = createMockDbRow();
      const orderBy = vi.fn().mockResolvedValueOnce([row]);
      const where = vi.fn().mockReturnValueOnce({ orderBy });
      const from = vi.fn().mockReturnValueOnce({ where, orderBy });
      const select = vi.fn().mockReturnValueOnce({ from });

      mockGetPersistenceClient.mockReturnValueOnce({ select });

      const req = new Request("http://localhost:3000/api/projects?roomId=jam-428f1d", {
        method: "GET",
      });
      const res = await listProjectsHandler(req);
      const body = (await res.json()) as { projects?: SavedProjectSummary[]; error?: string };

      expect(res.status).toBe(200);
      expect(where).toHaveBeenCalledTimes(1);
      expect(orderBy).toHaveBeenCalledTimes(1);
      expect(body.projects).toEqual([
        {
          id: row.id,
          roomId: row.roomId,
          name: row.name,
          createdAt: "2026-12-04T04:00:00.000Z",
          updatedAt: "2026-12-04T04:15:00.000Z",
        },
      ]);
    });

    it("lists all projects when roomId query param is omitted", async () => {
      const row = createMockDbRow();
      const orderBy = vi.fn().mockResolvedValueOnce([row]);
      const from = vi.fn().mockReturnValueOnce({ orderBy });
      const select = vi.fn().mockReturnValueOnce({ from });

      mockGetPersistenceClient.mockReturnValueOnce({ select });

      const req = new Request("http://localhost:3000/api/projects", { method: "GET" });
      const res = await listProjectsHandler(req);
      const body = (await res.json()) as { projects?: SavedProjectSummary[] };

      expect(res.status).toBe(200);
      expect(orderBy).toHaveBeenCalledTimes(1);
      expect(body.projects).toHaveLength(1);
    });
  });

  describe("POST /api/projects", () => {
    it("rejects invalid JSON, blank names, and invalid snapshots with 400", async () => {
      const badJsonReq = new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad-json",
      });
      expect((await createProjectHandler(badJsonReq)).status).toBe(400);

      const snapshot = createDefaultRoomSnapshot("jam-428f1d");
      const blankNameReq = new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: "jam-428f1d", name: "   ", snapshot }),
      });
      expect((await createProjectHandler(blankNameReq)).status).toBe(400);

      const badSnapshotReq = new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: "jam-428f1d", name: "Valid Name", snapshot: {} }),
      });
      expect((await createProjectHandler(badSnapshotReq)).status).toBe(400);
      expect(mockGetPersistenceClient).not.toHaveBeenCalled();
    });

    it("validates and persists RoomSnapshot JSONB and returns 201", async () => {
      const row = createMockDbRow({ name: "Synth Groove" });
      const returning = vi.fn().mockResolvedValueOnce([row]);
      const values = vi.fn().mockReturnValueOnce({ returning });
      const insert = vi.fn().mockReturnValueOnce({ values });

      mockGetPersistenceClient.mockReturnValueOnce({ insert });

      const req = new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId: "jam-428f1d",
          name: "  Synth Groove  ",
          snapshot: row.snapshot,
        }),
      });

      const res = await createProjectHandler(req);
      const body = (await res.json()) as { project?: SavedProjectRecord; error?: string };

      expect(res.status).toBe(201);
      expect(values).toHaveBeenCalledWith({
        roomId: "jam-428f1d",
        name: "Synth Groove",
        snapshot: { ...row.snapshot, roomId: "jam-428f1d" },
      });
      expect(body.project?.id).toBe(VALID_PROJECT_UUID);
      expect(body.project?.name).toBe("Synth Groove");
      expect(body.project?.snapshot.roomId).toBe("jam-428f1d");
    });
  });

  describe("GET /api/projects/[projectId]", () => {
    it("returns 400 for non-UUID projectId", async () => {
      const req = new Request("http://localhost:3000/api/projects/not-a-uuid", { method: "GET" });
      const res = await getProjectHandler(req, {
        params: Promise.resolve({ projectId: "not-a-uuid" }),
      });

      expect(res.status).toBe(400);
      expect(mockGetPersistenceClient).not.toHaveBeenCalled();
    });

    it("loads a full SavedProjectRecord by projectId and returns 404 when missing", async () => {
      const row = createMockDbRow();
      const limit = vi.fn().mockResolvedValueOnce([row]);
      const where = vi.fn().mockReturnValueOnce({ limit });
      const from = vi.fn().mockReturnValueOnce({ where });
      const select = vi.fn().mockReturnValueOnce({ from });

      mockGetPersistenceClient.mockReturnValueOnce({ select });

      const req = new Request(`http://localhost:3000/api/projects/${VALID_PROJECT_UUID}`, {
        method: "GET",
      });
      const res = await getProjectHandler(req, {
        params: Promise.resolve({ projectId: VALID_PROJECT_UUID }),
      });
      const body = (await res.json()) as { project?: SavedProjectRecord | null };

      expect(res.status).toBe(200);
      expect(body.project?.id).toBe(VALID_PROJECT_UUID);
      expect(body.project?.snapshot.roomId).toBe("jam-428f1d");

      // 404 case
      const limitEmpty = vi.fn().mockResolvedValueOnce([]);
      const whereEmpty = vi.fn().mockReturnValueOnce({ limit: limitEmpty });
      const fromEmpty = vi.fn().mockReturnValueOnce({ where: whereEmpty });
      const selectEmpty = vi.fn().mockReturnValueOnce({ from: fromEmpty });
      mockGetPersistenceClient.mockReturnValueOnce({ select: selectEmpty });

      const missingRes = await getProjectHandler(req, {
        params: Promise.resolve({ projectId: VALID_PROJECT_UUID }),
      });
      expect(missingRes.status).toBe(404);
    });
  });

  describe("DELETE /api/projects/[projectId]", () => {
    it("returns 400 for invalid UUID", async () => {
      const req = new Request("http://localhost:3000/api/projects/bad-id", { method: "DELETE" });
      const res = await deleteProjectHandler(req, {
        params: Promise.resolve({ projectId: "bad-id" }),
      });

      expect(res.status).toBe(400);
      expect(mockGetPersistenceClient).not.toHaveBeenCalled();
    });

    it("deletes an existing project and returns 404 when not found", async () => {
      const returning = vi.fn().mockResolvedValueOnce([{ id: VALID_PROJECT_UUID }]);
      const where = vi.fn().mockReturnValueOnce({ returning });
      const del = vi.fn().mockReturnValueOnce({ where });

      mockGetPersistenceClient.mockReturnValueOnce({ delete: del });

      const req = new Request(`http://localhost:3000/api/projects/${VALID_PROJECT_UUID}`, {
        method: "DELETE",
      });
      const res = await deleteProjectHandler(req, {
        params: Promise.resolve({ projectId: VALID_PROJECT_UUID }),
      });
      const body = (await res.json()) as { deleted?: boolean; projectId?: string };

      expect(res.status).toBe(200);
      expect(body).toEqual({ deleted: true, projectId: VALID_PROJECT_UUID });

      // 404 case
      const returningEmpty = vi.fn().mockResolvedValueOnce([]);
      const whereEmpty = vi.fn().mockReturnValueOnce({ returning: returningEmpty });
      const delEmpty = vi.fn().mockReturnValueOnce({ where: whereEmpty });
      mockGetPersistenceClient.mockReturnValueOnce({ delete: delEmpty });

      const missingRes = await deleteProjectHandler(req, {
        params: Promise.resolve({ projectId: VALID_PROJECT_UUID }),
      });
      expect(missingRes.status).toBe(404);
    });
  });
});