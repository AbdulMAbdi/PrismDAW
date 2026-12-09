import { NextResponse } from "next/server";
import {
  sanitizeSharedPreviewInput,
  SHARED_PREVIEW_MAX_BYTES,
  type CreateSharedPreviewResponse,
} from "@prismdaw/shared";
import { saveSharedPreview } from "@/lib/shareStorage";

function createShortShareId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 10);
}

export async function POST(
  request: Request,
): Promise<NextResponse<CreateSharedPreviewResponse | { error: string }>> {
  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return NextResponse.json({ error: "Failed to read request body." }, { status: 400 });
  }

  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > SHARED_PREVIEW_MAX_BYTES) {
    return NextResponse.json(
      { error: "Preview snapshot exceeds the 256 KB size limit." },
      { status: 413 },
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const id = createShortShareId();
  const sanitized = sanitizeSharedPreviewInput(parsedBody, id);
  if (!sanitized.ok) {
    return NextResponse.json({ error: sanitized.error }, { status: 400 });
  }

  try {
    await saveSharedPreview(sanitized.snapshot);
    return NextResponse.json(
      {
        id,
        url: `/share/${id}`,
        snapshot: sanitized.snapshot,
      },
      { status: 201 },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save preview snapshot." },
      { status: 500 },
    );
  }
}
