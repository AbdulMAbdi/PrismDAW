import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCaptureFeedback, mockCaptureMessage, mockCaptureException, mockSetTag, mockSetContext } =
  vi.hoisted(() => ({
    mockCaptureFeedback: vi.fn(() => "fb-evt"),
    mockCaptureMessage: vi.fn(() => "msg-evt"),
    mockCaptureException: vi.fn(() => "err-evt"),
    mockSetTag: vi.fn(),
    mockSetContext: vi.fn(),
  }));

vi.mock("@sentry/nextjs", () => ({
  captureFeedback: mockCaptureFeedback,
  captureMessage: mockCaptureMessage,
  captureException: mockCaptureException,
  withScope: (cb: (scope: { setTag: typeof mockSetTag; setContext: typeof mockSetContext }) => unknown) =>
    cb({ setTag: mockSetTag, setContext: mockSetContext }),
}));

import { POST } from "../route";
import {
  captureSentryFeedback,
  captureStudioError,
  collectStudioTelemetryContext,
} from "@/lib/telemetry";

describe("POST /api/feedback & telemetry guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("accepts valid feedback without emitting Sentry.captureMessage issues", async () => {
    const prevDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://examplePublicKey@o0.ingest.sentry.io/0";
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const req = new Request("http://localhost:3000/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "bug",
          message: "Piano roll note snapped slightly early at 1/8.",
          includeContext: true,
          context: {
            route: "/studio/jam-1234",
            playbackMode: "pattern",
            hasPatterns: true,
            hasBoothTakes: false,
            bpm: 128,
            capabilities: {
              webAudio: true,
              webgl2: true,
              getUserMedia: true,
              mediaRecorder: true,
            },
          },
        }),
      });

      const res = await POST(req);
      const data = (await res.json()) as { ok?: boolean; id?: string };

      expect(res.status).toBe(201);
      expect(data.ok).toBe(true);
      expect(typeof data.id).toBe("string");
      expect(infoSpy).toHaveBeenCalledTimes(1);
      expect(mockCaptureMessage).not.toHaveBeenCalled();
      expect(mockCaptureException).not.toHaveBeenCalled();
    } finally {
      infoSpy.mockRestore();
      if (prevDsn !== undefined) {
        process.env.NEXT_PUBLIC_SENTRY_DSN = prevDsn;
      } else {
        delete process.env.NEXT_PUBLIC_SENTRY_DSN;
      }
    }
  });

  it("rejects invalid category, short message, and malformed JSON with 400", async () => {
    const badCatReq = new Request("http://localhost:3000/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: "invalid", message: "Valid message text" }),
    });
    expect((await POST(badCatReq)).status).toBe(400);

    const shortMsgReq = new Request("http://localhost:3000/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: "idea", message: "hi" }),
    });
    expect((await POST(shortMsgReq)).status).toBe(400);

    const badJsonReq = new Request("http://localhost:3000/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-json",
    });
    expect((await POST(badJsonReq)).status).toBe(400);
  });

  it("safely no-ops telemetry helpers when NEXT_PUBLIC_SENTRY_DSN is unset", () => {
    const prevDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    try {
      const ctx = collectStudioTelemetryContext({ area: "unit-test" });
      expect(ctx.area).toBe("unit-test");
      expect(ctx.playbackMode).toBe("pattern");
      expect(captureStudioError(new Error("test error"), { area: "unit-test" })).toBeUndefined();
      expect(
        captureSentryFeedback({
          category: "ux",
          message: "Helpful note about controls",
          context: ctx,
        }),
      ).toBe(false);
      expect(mockCaptureFeedback).not.toHaveBeenCalled();
    } finally {
      if (prevDsn !== undefined) {
        process.env.NEXT_PUBLIC_SENTRY_DSN = prevDsn;
      }
    }
  });

  it("sends client-side Sentry.captureFeedback with category & source tags when DSN is set", () => {
    const prevDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://examplePublicKey@o0.ingest.sentry.io/0";
    try {
      const sent = captureSentryFeedback({
        category: "idea",
        message: "Add a metronome count-in option.",
        context: {
          route: "/studio/jam-9999",
          playbackMode: "song",
          hasPatterns: true,
          hasBoothTakes: true,
          bpm: 120,
        },
      });
      expect(sent).toBe(true);
      expect(mockSetTag).toHaveBeenCalledWith("feedback.category", "idea");
      expect(mockSetTag).toHaveBeenCalledWith("feedback.source", "client");
      expect(mockSetContext).toHaveBeenCalledWith(
        "prism_studio",
        expect.objectContaining({
          route: "/studio/jam-9999",
          playbackMode: "song",
          hasPatterns: true,
          hasBoothTakes: true,
          bpm: 120,
        }),
      );
      expect(mockCaptureFeedback).toHaveBeenCalledWith({
        message: "[IDEA] Add a metronome count-in option.",
      });
    } finally {
      if (prevDsn !== undefined) {
        process.env.NEXT_PUBLIC_SENTRY_DSN = prevDsn;
      } else {
        delete process.env.NEXT_PUBLIC_SENTRY_DSN;
      }
    }
  });
});
