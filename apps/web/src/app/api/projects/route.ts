import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { normalizeRoomSnapshot } from "@prismdaw/shared";
import type {
  RoomSnapshot,
  SavedProjectRecord,
  SavedProjectSummary,
  SaveProjectRequest,
} from "@prismdaw/shared";
import { getPersistenceClient, schema } from "@/db/client";

export interface ListProjectsResponse {
  projects: SavedProjectSummary[];
}

export interface SaveProjectResponse {
  project: SavedProjectRecord;
}

const MAX_PROJECT_NAME_LENGTH = 120;

function toProjectSummary(row: typeof schema.savedProjects.$inferSelect): SavedProjectSummary {
  return {
    id: row.id,
    roomId: row.roomId,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toProjectRecord(row: typeof schema.savedProjects.$inferSelect): SavedProjectRecord {
  return {
    ...toProjectSummary(row),
    snapshot: row.snapshot,
  };
}

function isValidSnapshot(snapshot: unknown): snapshot is RoomSnapshot {
  if (!snapshot || typeof snapshot !== "object") return false;
  const candidate = snapshot as Partial<RoomSnapshot>;
  return (
    typeof candidate.roomId === "string" &&
    candidate.roomId.trim().length > 0 &&
    typeof candidate.channels === "object" &&
    candidate.channels !== null &&
    typeof candidate.patterns === "object" &&
    candidate.patterns !== null &&
    Array.isArray(candidate.songClips) &&
    typeof candidate.transport === "object" &&
    candidate.transport !== null
  );
}

export async function GET(
  request: Request,
): Promise<NextResponse<ListProjectsResponse | { error: string }>> {
  const url = new URL(request.url);
  const roomId = url.searchParams.get("roomId")?.trim();

  try {
    const db = getPersistenceClient();
    const rows = roomId
      ? await db
        .select()
        .from(schema.savedProjects)
        .where(eq(schema.savedProjects.roomId, roomId))
        .orderBy(desc(schema.savedProjects.updatedAt))
      : await db
        .select()
        .from(schema.savedProjects)
        .orderBy(desc(schema.savedProjects.updatedAt));

    return NextResponse.json({ projects: rows.map(toProjectSummary) }, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load saved projects." },
      { status: 500 },
    );
  }
}

export async function POST(
  request: Request,
): Promise<NextResponse<SaveProjectResponse | { error: string }>> {
  let body: Partial<SaveProjectRequest>;
  try {
    body = (await request.json()) as Partial<SaveProjectRequest>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const roomId =
    typeof body.roomId === "string" && body.roomId.trim().length > 0
      ? body.roomId.trim()
      : typeof body.snapshot?.roomId === "string"
        ? body.snapshot.roomId.trim()
        : "";

  if (!name || name.length > MAX_PROJECT_NAME_LENGTH) {
    return NextResponse.json(
      { error: `Project name must be between 1 and ${MAX_PROJECT_NAME_LENGTH} characters.` },
      { status: 400 },
    );
  }

  if (!roomId) {
    return NextResponse.json({ error: "roomId is required." }, { status: 400 });
  }

  if (!isValidSnapshot(body.snapshot)) {
    return NextResponse.json({ error: "Valid snapshot payload is required." }, { status: 400 });
  }

  try {
    const db = getPersistenceClient();
    const normalizedSnapshot: RoomSnapshot = normalizeRoomSnapshot({
      ...body.snapshot,
      roomId,
    });

    const [inserted] = await db
      .insert(schema.savedProjects)
      .values({
        roomId,
        name,
        snapshot: normalizedSnapshot,
      })
      .returning();

    if (!inserted) {
      return NextResponse.json({ error: "Failed to persist project." }, { status: 500 });
    }

    return NextResponse.json({ project: toProjectRecord(inserted) }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save project." },
      { status: 500 },
    );
  }
}