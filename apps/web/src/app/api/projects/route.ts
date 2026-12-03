import { NextResponse } from "next/server";
import type {
  SavedProjectRecord,
  SavedProjectSummary,
  SaveProjectRequest,
} from "@prismdaw/shared";

export interface ListProjectsResponse {
  projects: SavedProjectSummary[];
}

export interface SaveProjectResponse {
  project: SavedProjectRecord;
}

export async function GET(request: Request): Promise<NextResponse<ListProjectsResponse>> {
  const url = new URL(request.url);
  const roomId = url.searchParams.get("roomId");

  // TODO(persistence): query saved_projects via getPersistenceClient(), optionally filtered by roomId, ordered by updated_at DESC
  void roomId;

  return NextResponse.json({ projects: [] }, { status: 200 });
}

export async function POST(
  request: Request,
): Promise<NextResponse<SaveProjectResponse | { error: string }>> {
  let body: SaveProjectRequest;
  try {
    body = (await request.json()) as SaveProjectRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // TODO(persistence): validate SaveProjectRequest payload, insert/upsert into saved_projects, and return persisted record
  const now = new Date().toISOString();
  const placeholder: SavedProjectRecord = {
    id: `proj-${crypto.randomUUID().slice(0, 8)}`,
    roomId: body.roomId,
    name: body.name,
    snapshot: body.snapshot,
    createdAt: now,
    updatedAt: now,
  };

  return NextResponse.json({ project: placeholder }, { status: 201 });
}
