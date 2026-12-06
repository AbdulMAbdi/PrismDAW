import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import type { FeedbackCategory, StudioTelemetryContext } from "@/lib/telemetry";

const VALID_CATEGORIES = new Set<FeedbackCategory>(["bug", "idea", "ux"]);
const MIN_MESSAGE_LENGTH = 3;
const MAX_MESSAGE_LENGTH = 2000;

interface FeedbackRequestBody {
  category?: unknown;
  message?: unknown;
  includeContext?: unknown;
  context?: unknown;
}

function sanitizeContext(raw: unknown): StudioTelemetryContext | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const safe: StudioTelemetryContext = {};

  if (typeof obj.route === "string") {
    safe.route = obj.route.slice(0, 120);
  }
  if (obj.playbackMode === "pattern" || obj.playbackMode === "song") {
    safe.playbackMode = obj.playbackMode;
  }
  if (typeof obj.hasPatterns === "boolean") {
    safe.hasPatterns = obj.hasPatterns;
  }
  if (typeof obj.hasBoothTakes === "boolean") {
    safe.hasBoothTakes = obj.hasBoothTakes;
  }
  if (typeof obj.bpm === "number" && Number.isFinite(obj.bpm)) {
    safe.bpm = Math.max(40, Math.min(240, Math.round(obj.bpm)));
  }
  if (obj.capabilities && typeof obj.capabilities === "object") {
    const caps = obj.capabilities as Record<string, unknown>;
    safe.capabilities = {
      webAudio: Boolean(caps.webAudio),
      webgl2: Boolean(caps.webgl2),
      getUserMedia: Boolean(caps.getUserMedia),
      mediaRecorder: Boolean(caps.mediaRecorder),
    };
  }
  return safe;
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: FeedbackRequestBody;
  try {
    body = (await request.json()) as FeedbackRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400 },
    );
  }

  const category =
    typeof body.category === "string" && VALID_CATEGORIES.has(body.category as FeedbackCategory)
      ? (body.category as FeedbackCategory)
      : null;

  if (!category) {
    return NextResponse.json(
      { error: "Please select a valid feedback category." },
      { status: 400 },
    );
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (message.length < MIN_MESSAGE_LENGTH) {
    return NextResponse.json(
      { error: "Please enter at least 3 characters of feedback." },
      { status: 400 },
    );
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json(
      { error: `Feedback must be ${MAX_MESSAGE_LENGTH} characters or fewer.` },
      { status: 400 },
    );
  }

  const includeContext = body.includeContext === true;
  const context = includeContext ? sanitizeContext(body.context) : undefined;
  const feedbackId = `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  try {
    console.info("[PrismFeedback]", {
      id: feedbackId,
      category,
      messageLength: message.length,
      message,
      context: context ?? null,
    });

    return NextResponse.json({ ok: true, id: feedbackId }, { status: 201 });
  } catch (err) {
    const serverDsn = (process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN)?.trim();
    if (serverDsn) {
      try {
        Sentry.captureException(err);
      } catch {
        // Ignore secondary Sentry reporting failures
      }
    }
    return NextResponse.json(
      { error: "Unable to process feedback right now." },
      { status: 500 },
    );
  }
}
