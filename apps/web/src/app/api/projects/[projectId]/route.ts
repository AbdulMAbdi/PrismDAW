import { NextResponse } from "next/server";
import type { SavedProjectRecord } from "@prismdaw/shared";

export interface ProjectRouteContext {
  params: Promise<{ projectId: string }>;
}

export async function GET(
  _request: Request,
  context: ProjectRouteContext,
): Promise<NextResponse<{ project: SavedProjectRecord | null }>> {
  const { projectId } = await context.params;

  // TODO(persistence): select SavedProjectRecord by projectId from saved_projects via getPersistenceClient()
  void projectId;

  return NextResponse.json({ project: null }, { status: 200 });
}

export async function DELETE(
  _request: Request,
  context: ProjectRouteContext,
): Promise<NextResponse<{ deleted: boolean; projectId: string }>> {
  const { projectId } = await context.params;

  // TODO(persistence): verify permissions and delete projectId from saved_projects via getPersistenceClient()
  return NextResponse.json({ deleted: false, projectId }, { status: 200 });
}
