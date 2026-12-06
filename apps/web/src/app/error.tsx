"use client";

import { useEffect } from "react";
import Link from "next/link";
import { captureStudioError } from "@/lib/telemetry";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureStudioError(error, { area: "app-error-boundary" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-primary)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-6 text-center shadow-2xl">
        <p className="font-mono text-[11px] font-semibold tracking-[0.18em] text-[var(--accent-primary)] uppercase">
          Studio Recovery
        </p>
        <h1 className="mt-2 text-lg font-bold">Something hit a snag</h1>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
          Prism encountered an unexpected error. Your browser audio engine has been safely paused.
          You can try reloading this view or return to the lobby.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => reset()}
            style={{
              backgroundColor: "var(--accent-primary)",
              color: "var(--accent-primary-contrast)",
            }}
            className="rounded-lg px-4 py-2 text-xs font-semibold transition hover:opacity-90"
          >
            Reload View
          </button>
          <Link
            href="/"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
          >
            Return to Lobby
          </Link>
        </div>
      </div>
    </div>
  );
}
