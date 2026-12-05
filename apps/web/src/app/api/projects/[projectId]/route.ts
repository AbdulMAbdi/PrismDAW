import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { normalizeRoomSnapshot } from "@prismdaw/shared";
import type { SavedProjectRecord } from "@prismdaw/shared";
import { getPersistenceClient, schema } from "@/db/client";

export interface ProjectRouteContext {
  params: Promise<{ projectId: string }>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

function toProjectRecord(row: typeof schema.savedProjects.$inferSelect): SavedProjectRecord {
  return {
    id: row.id,
    roomId: row.roomId,
    name: row.name,
    snapshot: normalizeRoomSnapshot(row.snapshot),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function GET(
  _request: Request,
  context: ProjectRouteContext,
): Promise<NextResponse<{ project: SavedProjectRecord | null } | { error: string }>> {
  const { projectId } = await context.params;
  const trimmedId = projectId.trim();

  if (!isValidUuid(trimmedId)) {
    return NextResponse.json({ error: "Invalid projectId format." }, { status: 400 });
  }

  try {
    const db = getPersistenceClient();
    const [row] = await db
      .select()
      .from(schema.savedProjects)
      .where(eq(schema.savedProjects.id, trimmedId))
      .limit(1);

    if (!row) {
      return NextResponse.json({ project: null, error: "Project not found." }, { status: 404 });
    }

    return NextResponse.json({ project: toProjectRecord(row) }, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch project." },
      { status: 500 },
    );
  }
}

export async function DELETE(
  _request: Request,
  context: ProjectRouteContext,
): Promise<
  NextResponse<{ deleted: boolean; projectId: string } | { error: string; projectId: string }>
> {
  const { projectId } = await context.params;
  const trimmedId = projectId.trim();

  if (!isValidUuid(trimmedId)) {
    return NextResponse.json(
      { error: "Invalid projectId format.", projectId: trimmedId },
      { status: 400 },
    );
  }

  try {
    const db = getPersistenceClient();
    const [deletedRow] = await db
      .delete(schema.savedProjects)
      .where(eq(schema.savedProjects.id, trimmedId))
      .returning({ id: schema.savedProjects.id });

    if (!deletedRow) {
      return NextResponse.json(
        { deleted: false, projectId: trimmedId, error: "Project not found." },
        { status: 404 },
      );
    }

    return NextResponse.json({ deleted: true, projectId: deletedRow.id }, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to delete project.",
        projectId: trimmedId,
      },
      { status: 500 },
    );
  }
}