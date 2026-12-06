import * as Sentry from "@sentry/nextjs";
import { useJamStore } from "@/store/useJamStore";

export type FeedbackCategory = "bug" | "idea" | "ux";

export interface BrowserCapabilitiesContext {
  webAudio: boolean;
  webgl2: boolean;
  getUserMedia: boolean;
  mediaRecorder: boolean;
}

export interface StudioTelemetryContext {
  route?: string;
  area?: string;
  playbackMode?: "pattern" | "song";
  hasPatterns?: boolean;
  hasBoothTakes?: boolean;
  bpm?: number;
  capabilities?: BrowserCapabilitiesContext;
}

export function isSentryConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN?.trim());
}

export function detectBrowserCapabilities(): BrowserCapabilitiesContext {
  if (typeof window === "undefined") {
    return {
      webAudio: false,
      webgl2: false,
      getUserMedia: false,
      mediaRecorder: false,
    };
  }

  const webAudio =
    typeof window.AudioContext === "function" ||
    typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext ===
      "function";

  let webgl2 = false;
  try {
    const canvas = document.createElement("canvas");
    webgl2 = Boolean(canvas.getContext("webgl2"));
  } catch {
    webgl2 = false;
  }

  const getUserMedia = Boolean(
    typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function",
  );

  const mediaRecorder = typeof MediaRecorder !== "undefined";

  return { webAudio, webgl2, getUserMedia, mediaRecorder };
}

/**
 * Collects lightweight, non-PII studio state and browser feature flags for error/feedback context.
 */
export function collectStudioTelemetryContext(
  overrides?: Partial<StudioTelemetryContext>,
): StudioTelemetryContext {
  const route =
    overrides?.route ??
    (typeof window !== "undefined" ? window.location.pathname : undefined);

  let playbackMode: "pattern" | "song" | undefined;
  let hasPatterns: boolean | undefined;
  let hasBoothTakes: boolean | undefined;
  let bpm: number | undefined;

  try {
    const state = useJamStore.getState();
    const rawMode = state.transport.playbackMode ?? state.transport.mode;
    playbackMode = rawMode === "song" ? "song" : "pattern";
    hasPatterns = Object.keys(state.patterns).length > 0;
    hasBoothTakes = state.boothClips.length > 0;
    bpm = state.transport.bpm;
  } catch {
    // Store may be unavailable during early SSR/global crash recovery
  }

  return {
    route,
    area: overrides?.area,
    playbackMode: overrides?.playbackMode ?? playbackMode,
    hasPatterns: overrides?.hasPatterns ?? hasPatterns,
    hasBoothTakes: overrides?.hasBoothTakes ?? hasBoothTakes,
    bpm: overrides?.bpm ?? bpm,
    capabilities: overrides?.capabilities ?? detectBrowserCapabilities(),
  };
}

/**
 * Reports an error to Sentry with non-PII Prism Studio context when Sentry is configured.
 * No-ops cleanly when NEXT_PUBLIC_SENTRY_DSN is unset.
 */
export function captureStudioError(
  error: unknown,
  overrides?: Partial<StudioTelemetryContext>,
): string | undefined {
  if (!isSentryConfigured()) {
    return undefined;
  }

  const context = collectStudioTelemetryContext(overrides);

  try {
    return Sentry.withScope((scope) => {
      if (context.area) {
        scope.setTag("studio.area", context.area);
      }
      if (context.playbackMode) {
        scope.setTag("studio.mode", context.playbackMode);
      }
      scope.setContext("prism_studio", {
        route: context.route ?? "unknown",
        playbackMode: context.playbackMode ?? "unknown",
        hasPatterns: context.hasPatterns ?? false,
        hasBoothTakes: context.hasBoothTakes ?? false,
        bpm: context.bpm ?? null,
        ...context.capabilities,
      });
      return Sentry.captureException(error);
    });
  } catch {
    return undefined;
  }
}

/**
 * Forwards user feedback to Sentry's User Feedback API when configured.
 * Returns true if Sentry accepted the feedback event.
 */
export function captureSentryFeedback(params: {
  category: FeedbackCategory;
  message: string;
  name?: string;
  email?: string;
  context?: StudioTelemetryContext;
}): boolean {
  if (!isSentryConfigured()) {
    return false;
  }

  try {
    const formattedMessage = `[${params.category.toUpperCase()}] ${params.message}`;
    if (typeof Sentry.captureFeedback === "function") {
      Sentry.withScope((scope) => {
        scope.setTag("feedback.category", params.category);
        scope.setTag("feedback.source", "client");
        if (params.context) {
          scope.setContext("prism_studio", {
            route: params.context.route ?? "unknown",
            playbackMode: params.context.playbackMode ?? "unknown",
            hasPatterns: params.context.hasPatterns ?? false,
            hasBoothTakes: params.context.hasBoothTakes ?? false,
            bpm: params.context.bpm ?? null,
            ...params.context.capabilities,
          });
        }
        Sentry.captureFeedback({
          message: formattedMessage,
          ...(params.name ? { name: params.name } : {}),
          ...(params.email ? { email: params.email } : {}),
        });
      });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
