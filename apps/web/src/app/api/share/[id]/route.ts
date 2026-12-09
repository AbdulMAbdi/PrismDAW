import { NextResponse } from "next/server";
import type { SharedPreviewSnapshot } from "@prismdaw/shared";
import { getSharedPreview, isValidShareId } from "@/lib/shareStorage";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse<{ snapshot: SharedPreviewSnapshot } | { error: string }>> {
  const { id } = await context.params;
  if (!id || !isValidShareId(id)) {
    return NextResponse.json({ error: "Preview not found." }, { status: 404 });
  }

  try {
    const snapshot = await getSharedPreview(id);
    if (!snapshot) {
      return NextResponse.json({ error: "Preview not found." }, { status: 404 });
    }
    return NextResponse.json({ snapshot }, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load preview." },
      { status: 500 },
    );
  }
}
